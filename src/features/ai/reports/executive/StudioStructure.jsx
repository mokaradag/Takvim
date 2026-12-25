'use client';
import React, { useEffect, useId, useRef, useState } from 'react';
import { Icons } from '../../../../components/icons';
import { sectionPresentationConflicts } from '../../../../domain/ai/report/reportComponentComposition.js';
import { REPORT_SOURCE_NOTE_ID } from '../../../../domain/ai/report/reportSources.js';
import {
  normalizeReportSectionHeading,
  normalizeReportSectionPurpose,
  REPORT_APPROACH_DESCRIPTIONS,
  REPORT_APPROACH_LABELS,
  REPORT_APPROACHES,
  REPORT_CUSTOM_ROLE_LABELS,
  REPORT_CUSTOM_SECTION_ROLES,
  REPORT_STRUCTURE_LIMITS
} from '../../../../domain/ai/report/reportStructure.js';
import {
  addCustomStructureSection,
  assignSourceToNewSection,
  canAddCustomSection,
  dropSourceMappings,
  modeChangeLoses,
  moveStructureSection,
  removeCustomStructureSection,
  renameStructureSection,
  setSourceDecision,
  setStructureApproach,
  setStructureMode,
  setStructurePurpose,
  setStructureRole,
  sourceDecision,
  structureErrorTarget,
  structureInput,
  structureRecommendation,
  structureRows,
  structureSectionAssignments,
  structureSectionConflicts,
  toggleOptionalSection
} from './studioStructureModel.js';
import { useModalFocusTrap } from '../../../../hooks/useModalFocusTrap';
import { useStudioTextEdit } from './studioTextEdit.js';

/**
 * Bilgin Aşama 4I-E2 — Rapor yapısı ve kaynak yerleşimi kartı.
 *
 * Yaklaşım yetkili kapsamı değiştirmez; yalnızca anlatının merkezini ve varsayılan başlıkları belirler. Akıllı kipte
 * bölüm düzeni kurumsaldır ve Bilgin ek kaynakları kendisi yerleştirir; özelleştirilmiş kipte başlık, sıra, özel
 * bölüm ve bölüme atama yöneticinindir. Kaynak hiçbir zaman sessizce başka bölüme taşınmaz: bölüm kaldırma ya da
 * kapatma yalnızca atanmış kaynaklar için verilen açık kararla uygulanır. Başlık ve amaç metinleri güvenilmez
 * kullanıcı metnidir; yalnızca metin olarak gösterilir. Kesin doğrulama yapılandırma ön denetimi ve sunucudadır.
 */

const SHORT_TEXT_ERROR = 'Görünmez veya desteklenmeyen karakterleri kaldırın.';
const DUPLICATE_HEADING = 'Bu başlık başka bir bölümde ya da raporun sabit bölümlerinde (Ekler, Kaynak ve Yöntem Notu) kullanılıyor; büyük/küçük harf ve boşluk farkı başlıkları ayırmaz.';
const MODE_ITEMS = Object.freeze([
  Object.freeze({ value: 'akilli', icon: 'Wand', label: 'Akıllı rapor oluşturma' }),
  Object.freeze({ value: 'ozel', icon: 'Sliders', label: 'Özelleştirilmiş' })
]);
const APPROACH_ICONS = Object.freeze({ mevcut: 'Notes', faaliyet: 'Activity', proje: 'Briefcase', program_portfoy: 'Layers', karma: 'Hierarchy' });
const MODE_HINTS = Object.freeze({
  akilli: 'Bilgin bölümleri kurumsal düzende yazar ve ek kaynakları ilgili bölümlere kendisi yerleştirir. Başlıklar seçtiğiniz yaklaşıma göre adlandırılır.',
  ozel: 'Bölüm başlıklarını, sırasını ve özel bölümleri siz belirlersiniz; açık tercihleriniz önceliklidir. Zorunlu sorumluluklar kaldırılamaz, başlıkları değiştirilebilir.'
});
const DECISION_HINTS = Object.freeze({
  otomatik: 'Bilgin kaynağı ilgili bölümlerde kullanır.',
  ata: 'Kaynak yalnızca seçilen bölümlerde kullanılabilir.',
  haric: 'Kaynak bu rapora ve modele gönderilmez; kaynak oturumunda kalır.'
});

function twoDigits(value) {
  return String(value).padStart(2, '0');
}

export function StudioStructure({ config, onChange, scopeType = null, structureHeadings, availability = {}, error = null, locked = false, loadingDraft = false, configurationDraftId = null, invalidNote = false }) {
  const id = useId();
  const rootRef = useRef(null);
  const focusRef = useRef(null);
  const confirmationRef = useRef(null);
  const focusValidation = useRef(false);
  const pointerApproach = useRef(null);
  const [moveNotice, setMoveNotice] = useState('');
  const focusedSource = useRef(null);
  const focusedResolution = useRef(null);
  const [pendingAction, setPending] = useState(null);
  const draftChanged = pendingAction !== null && pendingAction.draftId !== configurationDraftId;
  const pending = draftChanged ? null : pendingAction;
  const [confirmSmart, setConfirmSmart] = useState(false);
  const raw = structureInput(config);
  const editable = raw.kip === 'ozel';
  const rows = structureRows(config, scopeType, structureHeadings);
  const recommended = structureRecommendation(scopeType);
  const target = structureErrorTarget(error?.path, config);
  const { sourceItems = [], staleIds = [] } = availability;
  const assignments = structureSectionAssignments(config, availability);
  const preferences = config.sunum?.bilesenler?.bolumler ?? [];
  const conflicts = pending ? structureSectionConflicts(config, pending.kimlik) : null;
  const conflictKey = conflicts ? JSON.stringify([[...conflicts.yalniz].sort(), [...conflicts.paylasimli].sort()]) : null;
  const names = new Map(sourceItems.map((item) => [item.kimlik, sourceLabel(item)]));
  const customCount = rows.filter((row) => row.ozel).length;
  const openRows = rows.filter((row) => !row.kapali);
  const generalError = error && (!editable || !target.bolum) && !target.kaynak ? error.message : null;

  useEffect(() => {
    const dialog = confirmationRef.current;
    if (!confirmSmart || !dialog) return undefined;
    dialog.showModal();
    return () => dialog.close();
  }, [confirmSmart]);

  useEffect(() => {
    if (draftChanged) {
      if (document.activeElement === document.body) focusRef.current = 'baslik';
      setPending(null);
    }
  }, [draftChanged]);

  useEffect(() => {
    const vanishedSource = focusedSource.current && !names.has(focusedSource.current) && document.activeElement === document.body;
    if (vanishedSource) focusedSource.current = null;
    const refreshedResolution = pending && focusedResolution.current && focusedResolution.current !== conflictKey
      && document.activeElement === document.body;
    if (refreshedResolution) focusedResolution.current = null;
    const request = focusRef.current ?? (refreshedResolution ? `${pending.kimlik}:karar` : null)
      ?? (vanishedSource ? 'eski-esleme' : null) ?? (focusValidation.current && error
      ? (target.bolum ? `${target.bolum}:${target.alan ?? 'baslik'}` : target.kaynak ? `${target.kaynak}:yerlesim` : 'baslik')
      : null);
    focusRef.current = null;
    focusValidation.current = false;
    if (!request) return;
    const root = rootRef.current;
    const find = (key) => root?.querySelector(`[data-ers-focus="${key}"]`);
    const [kimlik, kind] = request.split(':');
    const fallback = kind === 'yukari' ? 'asagi' : kind === 'asagi' ? 'yukari' : null;
    const element = [find(request), fallback && find(`${kimlik}:${fallback}`), find('ekle'), find('baslik')]
      .find((candidate) => candidate && !candidate.disabled);
    element?.focus({ preventScroll: true });
    element?.scrollIntoView?.({ block: 'nearest', behavior: 'instant' });
  });

  const change = (next, focus = null, validateFocus = false) => {
    if (next === config) return;
    focusValidation.current = validateFocus;
    focusRef.current = focus;
    onChange(next);
  };
  const sourceName = (sourceId) => names.get(sourceId)
    ?? (sourceId === REPORT_SOURCE_NOTE_ID && invalidNote ? 'Ek bilgi (düzeltme bekliyor)' : 'Kaldırılmış kaynak');

  const requestRemove = (row) => {
    const conflicts = structureSectionConflicts(config, row.kimlik);
    if (conflicts.yalniz.length || conflicts.paylasimli.length || sectionPresentationConflicts(preferences, { bolum: row.kimlik }).length) {
      focusRef.current = `${row.kimlik}:karar`;
      setPending({ action: 'remove', kimlik: row.kimlik, draftId: configurationDraftId });
    } else {
      setPending(null);
      change(removeCustomStructureSection(config, row.kimlik), 'ekle');
    }
  };
  const requestToggle = (row, open) => {
    if (open) {
      setPending(null);
      change(toggleOptionalSection(config, row.kimlik, true), `${row.kimlik}:dahil`);
      return;
    }
    const conflicts = structureSectionConflicts(config, row.kimlik);
    if (conflicts.yalniz.length || conflicts.paylasimli.length || sectionPresentationConflicts(preferences, { bolum: row.kimlik }).length) {
      focusRef.current = `${row.kimlik}:karar`;
      setPending({ action: 'close', kimlik: row.kimlik, draftId: configurationDraftId });
    } else {
      setPending(null);
      change(toggleOptionalSection(config, row.kimlik, false), `${row.kimlik}:dahil`);
    }
  };
  const applyResolution = (decision) => {
    const { action, kimlik } = pending;
    const next = action === 'remove' ? removeCustomStructureSection(config, kimlik, decision) : toggleOptionalSection(config, kimlik, false, decision);
    if (next === config) return;
    setPending(null);
    change(next, action === 'remove' ? 'ekle' : `${kimlik}:dahil`);
  };
  const setMode = (kip) => {
    if (kip === raw.kip) return;
    if (kip === 'akilli' && (modeChangeLoses(config) || preferences.length)) {
      focusRef.current = 'kip:vazgec';
      setConfirmSmart(true);
      return;
    }
    setConfirmSmart(false);
    setPending(null);
    change(setStructureMode(config, kip));
  };
  const cancelSmart = () => {
    confirmationRef.current?.close();
    focusRef.current = 'kip:ozel';
    setConfirmSmart(false);
  };
  const applySmart = () => {
    confirmationRef.current?.close();
    setConfirmSmart(false);
    setPending(null);
    change(setStructureMode(config, 'akilli'), 'kip:akilli');
  };
  useModalFocusTrap({ containerRef: confirmationRef, onClose: cancelSmart, enabled: confirmSmart, priority: 600 });
  const addSection = () => {
    const added = addCustomStructureSection(config, { structureHeadings });
    if (added.kimlik) change(added.config, `${added.kimlik}:baslik`);
  };

  return <section ref={rootRef} className="ers-structure" aria-labelledby={`${id}-baslik`}>
    <div className="ers-section-head">
      <h3 id={`${id}-baslik`} data-ers-focus="baslik" tabIndex={-1}>Rapor yapısı ve kaynak yerleşimi</h3>
      <p>Raporun neyi merkeze alacağını ve bölüm düzenini seçin. Yaklaşım yetkili kapsamı değiştirmez; sayılar, tablolar ve zorunlu açıklamalar her durumda sunucudan gelir.</p>
    </div>
    {generalError && <p className="ers-field-error" role="status"><Icons.Alert size={13} aria-hidden="true" /> {generalError}</p>}

    <div className="ers-field">
      <div className="ers-field-head">
        <span className="ers-field-label" id={`${id}-yaklasim`}>Raporlama yaklaşımı</span>
        <span className="ers-field-hint">{recommended ? `Bu kapsam için önerilen: ${REPORT_APPROACH_LABELS[recommended]}` : 'Kapsam seçildiğinde öneri gösterilir'}</span>
      </div>
      <div className="ers-option-cards has-icons ers-structure-approaches" role="radiogroup" aria-labelledby={`${id}-yaklasim`}
        onKeyDown={() => { pointerApproach.current = null; }}>
        {[null, ...REPORT_APPROACHES].map((approach) => {
          const value = approach ?? 'mevcut';
          const active = (raw.yaklasim ?? null) === approach;
          const Icon = Icons[APPROACH_ICONS[value]];
          return <label key={value} className={`ers-option-card${active ? ' is-active' : ''}`}
            onPointerDown={() => { pointerApproach.current = value; }}>
            <input type="radio" name={`${id}-yaklasim-r`} value={value} checked={active} onChange={() => {
              const focusError = pointerApproach.current === value;
              pointerApproach.current = null;
              change(setStructureApproach(config, approach), null, focusError);
            }} />
            <Icon size={16} aria-hidden="true" />
            <span className="ers-structure-card-head">
              <strong>{approach ? REPORT_APPROACH_LABELS[approach] : 'Mevcut yapı'}</strong>
              {approach && approach === recommended && <span className="ers-badge is-edited">Önerilen</span>}
            </span>
            <small>{approach ? REPORT_APPROACH_DESCRIPTIONS[approach] : 'Kurumsal varsayılan bölüm başlıkları; bugünkü raporla aynı düzen.'}</small>
          </label>;
        })}
      </div>
    </div>

    <div className="ers-field">
      <div className="ers-field-head"><span className="ers-field-label" id={`${id}-kip`}>Oluşturma biçimi</span></div>
      <div className="seg" role="radiogroup" aria-labelledby={`${id}-kip`}>
        {MODE_ITEMS.map((item) => {
          const Icon = Icons[item.icon];
          return <label key={item.value} className={raw.kip === item.value ? 'is-active' : ''}>
            <input type="radio" name={`${id}-kip-r`} value={item.value} checked={raw.kip === item.value} data-ers-focus={`kip:${item.value}`}
              disabled={loadingDraft && item.value === 'akilli' && editable} onChange={() => setMode(item.value)} />
            <span><Icon size={13} aria-hidden="true" />{item.label}</span>
          </label>;
        })}
      </div>
      <small className="ers-hint">{loadingDraft && editable ? 'Akıllı oluşturma, kayıtlı yerleşim kararları okunduktan sonra seçilebilir.' : MODE_HINTS[raw.kip] ?? MODE_HINTS.akilli}</small>
      {confirmSmart && <dialog ref={confirmationRef} className="ers-structure-confirm" role="alertdialog" aria-modal="true"
        aria-labelledby={`${id}-onay`} onCancel={(event) => { event.preventDefault(); cancelSmart(); }}>
        <p id={`${id}-onay`}><Icons.Alert size={14} aria-hidden="true" /> Akıllı rapor oluşturmaya dönülürse özel bölümler, başlık ve sıra değişiklikleri ile bölüme atamalar kaldırılır. Rapor dışı bırakılan kaynaklar korunur.{preferences.length > 0 && ' Bölüm biçim tercihleri de kaldırılır.'}</p>
        <div className="ers-structure-confirm-actions">
          <button type="button" className="btn sm primary" onClick={applySmart}><Icons.Sparkles size={13} aria-hidden="true" /> Akıllı oluşturmaya geç</button>
          <button type="button" className="btn sm" data-ers-focus="kip:vazgec" onClick={cancelSmart}><Icons.Close size={13} aria-hidden="true" /> Vazgeç</button>
        </div>
      </dialog>}
    </div>

    {editable ? <div className="ers-field">
      <div className="ers-field-head">
        <span className="ers-field-label" id={`${id}-bolumler`}>Bölüm düzeni</span>
        <span className="ers-field-hint">{customCount}/{REPORT_STRUCTURE_LIMITS.maxCustomSections} özel bölüm · {rows.length}/{REPORT_STRUCTURE_LIMITS.maxNarrativeSections} anlatı bölümü</span>
      </div>
      <p className="ers-group-note"><Icons.Shield size={13} aria-hidden="true" /> Yönetici değerlendirmesi, öne çıkan gelişmeler, faaliyetler ve ilerleme, genel sonuç ile kaynak ve yöntem notu her raporda bulunur. Anlatı başlıklarını değiştirebilirsiniz. Kaynak ve Yöntem Notu’nun başlığı sabittir. Yönetici Değerlendirmesi ilk, Genel Sonuç son anlatı bölümüdür.</p>
      <div className="ers-visually-hidden" role="status">{moveNotice}</div>
      <ol className="ers-structure-list" aria-labelledby={`${id}-bolumler`}>
        {rows.map((row, index) => <StructureRow key={row.kimlik} row={row} index={index} loadingDraft={loadingDraft}
          assigned={(assignments.get(row.kimlik) ?? []).map(sourceName)}
          error={target.bolum === row.kimlik ? error.message : null} errorField={target.alan}
          onRename={(text) => change(renameStructureSection(config, row.kimlik, text))}
          onPurpose={(text) => change(setStructurePurpose(config, row.kimlik, text))}
          onRole={(rol) => change(setStructureRole(config, row.kimlik, rol))}
          onMove={(delta) => {
            const next = moveStructureSection(config, row.kimlik, delta);
            if (next === config) return;
            setMoveNotice(`${row.gorunenBaslik || 'Bölüm'}, ${index + delta + 1}. sıraya taşındı.`);
            change(next, `${row.kimlik}:${delta < 0 ? 'yukari' : 'asagi'}`);
          }}
          onRemove={() => requestRemove(row)}
          onToggle={(open) => requestToggle(row, open)}
          resolution={pending?.kimlik === row.kimlik ? <ResolutionPanel key={conflictKey} action={pending.action} row={row}
            sources={conflicts.yalniz.map(sourceName)} shared={conflicts.paylasimli.length}
            removesPreference={sectionPresentationConflicts(preferences, { bolum: row.kimlik }).length > 0}
            targets={openRows.filter((item) => item.kimlik !== row.kimlik)} configurationDraftId={configurationDraftId}
            onFocus={() => { focusedResolution.current = conflictKey; }}
            onBlur={(event) => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) focusedResolution.current = null; }}
            onApply={applyResolution} onCancel={() => { setPending(null); focusRef.current = `${row.kimlik}:${pending.action === 'remove' ? 'kaldir' : 'dahil'}`; }} /> : null} />)}
      </ol>
      <div className="ers-structure-add">
        <button type="button" className="btn sm" data-ers-focus="ekle" disabled={locked || loadingDraft || !canAddCustomSection(config)} onClick={addSection}>
          <Icons.Plus size={13} aria-hidden="true" /> Özel bölüm ekle
        </button>
        <small className="ers-hint">{loadingDraft ? 'Özel bölüm eklemek için kayıtlı taslağın okunmasını bekleyin.' : canAddCustomSection(config)
          ? 'Özel bölüm Genel Sonuç’tan önce eklenir; başlığını ve amacını yazın, ardından sırasını değiştirin.'
          : 'Özel bölüm sınırına ulaşıldı.'}</small>
      </div>
    </div> : <details className="ers-structure-preview">
      <summary>Raporun bölüm düzeni</summary>
      <ol>
        {openRows.map((row) => <li key={row.kimlik}>{row.gorunenBaslik}{row.istegeBagli ? ' (ilgili kanıt varsa)' : ''}</li>)}
        <li className="is-server">Kaynak ve Yöntem Notu</li>
      </ol>
      <small className="ers-hint">Başlıkları ve sırayı değiştirmek, özel bölüm eklemek ya da kaynakları bölümlere atamak için Özelleştirilmiş biçimi seçin.</small>
    </details>}

    {(sourceItems.length > 0 || staleIds.length > 0) && <div className="ers-field">
      <div className="ers-field-head">
        <span className="ers-field-label" id={`${id}-kaynaklar`}>Kaynak yerleşimi</span>
        <span className="ers-field-hint">Bir kaynak birden çok bölüme atanabilir</span>
      </div>
      {staleIds.length > 0 && <div className="ers-structure-stale" role="status">
        <Icons.Alert size={14} aria-hidden="true" />
        <span>Yerleşimde artık bulunmayan {staleIds.length} kaynak var (oturumu değişmiş, silinmiş, süresi dolmuş ya da boşaltılmış). Rapor oluşturmadan önce bu kararları kaldırın.</span>
        <button type="button" className="btn sm" data-ers-focus="eski-esleme" onClick={() => change(dropSourceMappings(config, staleIds), 'baslik')}><Icons.Close size={13} aria-hidden="true" /> Yerleşimden kaldır</button>
      </div>}
      {sourceItems.length > 0 && <ul className="ers-structure-sources" aria-labelledby={`${id}-kaynaklar`}
        onFocus={(event) => { focusedSource.current = event.target.closest('[data-ers-kaynak]')?.dataset.ersKaynak ?? null; }}
        onBlur={(event) => { if (event.relatedTarget) focusedSource.current = null; }}>
        {sourceItems.map((item) => <SourceRow key={item.kimlik} item={item} decision={sourceDecision(config, item.kimlik)} rows={openRows}
          canCreate={!loadingDraft && canAddCustomSection(config)} editable={editable}
          error={target.kaynak === item.kimlik ? error.message : null}
          onDecision={(karar, bolumler) => change(setSourceDecision(config, item.kimlik, karar, bolumler))}
          onCreate={() => {
            const created = assignSourceToNewSection(config, item.kimlik, { structureHeadings });
            if (created.kimlik) change(created.config, `${created.kimlik}:baslik`);
          }} />)}
      </ul>}
    </div>}
  </section>;
}

function preventRepeatedMove(event) {
  if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
}

function StructureRow({ row, index, assigned, error, errorField, onRename, onPurpose, onRole, onMove, onRemove, onToggle, resolution, loadingDraft }) {
  const id = useId();
  const headingEdit = useStudioTextEdit(row.baslik, REPORT_STRUCTURE_LIMITS.maxHeadingChars, onRename);
  const purposeEdit = useStudioTextEdit(row.amac, REPORT_STRUCTURE_LIMITS.maxPurposeChars, onPurpose);
  const invalidHeading = row.baslik !== '' && !normalizeReportSectionHeading(row.baslik).ok;
  const emptyCustom = row.ozel && !row.baslik.trim();
  const invalidPurpose = row.amac !== '' && !normalizeReportSectionPurpose(row.amac).ok;
  const headingError = invalidHeading ? SHORT_TEXT_ERROR : emptyCustom ? 'Özel bölüm başlığı gerekli.'
    : row.cakisan ? DUPLICATE_HEADING : errorField !== 'amac' ? error : null;
  const headingMessage = headingError ?? (headingEdit.rejected ? 'Karakter sınırına ulaşıldı.' : null);
  const purposeError = invalidPurpose ? SHORT_TEXT_ERROR : errorField === 'amac' ? error : null;
  const purposeMessage = purposeError ?? (purposeEdit.rejected ? 'Karakter sınırına ulaşıldı.' : null);
  const customLabel = `Özel bölüm ${row.kimlik.slice(5)}`;
  const label = row.gorunenBaslik || 'Başlıksız özel bölüm';
  return <li className={`ers-structure-row${row.ozel ? ' is-custom' : ''}${row.kapali ? ' is-closed' : ''}`}>
    <span className="ers-structure-index" aria-hidden="true">{twoDigits(index + 1)}</span>
    <div className="ers-structure-body">
      <label className="ers-structure-heading">
        <span className="ers-visually-hidden">{row.ozel ? `Özel bölüm başlığı (${customLabel})` : `${row.varsayilanBaslik} bölümünün başlığı`}</span>
        <input className="ers-input" type="text" {...headingEdit.inputProps} data-ers-focus={`${row.kimlik}:baslik`}
          placeholder={row.ozel ? 'Bölüm başlığı' : 'Varsayılan başlık'}
          aria-invalid={Boolean(headingError) || undefined} aria-describedby={headingMessage ? `${id}-hata` : `${id}-bilgi`} />
      </label>
      <span className="ers-structure-meta" id={`${id}-bilgi`}>
        {row.sabit || (!row.istegeBagli && !row.ozel) ? <span className="ers-locked"><Icons.Shield size={11} aria-hidden="true" />Zorunlu</span> : null}
        {row.istegeBagli && <span className="ers-locked">
          {row.kapali ? 'İsteğe bağlı · kapalı' : assigned.length ? 'Kaynak atamasıyla zorunlu' : 'İsteğe bağlı'}
        </span>}
        {row.ozel && <span className="ers-badge is-edited">Özel bölüm</span>}
        {!row.ozel && <span>Varsayılan: {row.varsayilanBaslik}</span>}
        {assigned.length > 0 && <span>Atanan kaynak: {assigned.join(', ')}</span>}
      </span>
      {headingMessage && <small className="ers-field-error" id={`${id}-hata`} role="status">{headingMessage}</small>}
      {row.ozel && <div className="ers-structure-custom">
        <label className="ers-field">
          <span className="ers-field-head"><span className="ers-field-label">Bölümün amacı (isteğe bağlı)<span className="ers-visually-hidden"> — {customLabel}</span></span>
            <span className="ers-field-hint">{Array.from(row.amac).length}/{REPORT_STRUCTURE_LIMITS.maxPurposeChars}</span></span>
          <input className="ers-input" type="text" {...purposeEdit.inputProps} placeholder="Örn. Teknik destek ekibinin dönem içindeki çalışmalarını özetle."
            data-ers-focus={`${row.kimlik}:amac`} aria-invalid={Boolean(purposeError) || undefined} aria-describedby={purposeMessage ? `${id}-amac-hata` : undefined} />
          {purposeMessage && <small className="ers-field-error" id={`${id}-amac-hata`} role="status">{purposeMessage}</small>}
        </label>
        <label className="ers-field">
          <span className="ers-field-label">Bölüm türü<span className="ers-visually-hidden"> — {customLabel}</span></span>
          <select className="ers-select" value={row.rol} onChange={(event) => onRole(event.target.value)}>
            {REPORT_CUSTOM_SECTION_ROLES.map((rol) => <option key={rol} value={rol}>{REPORT_CUSTOM_ROLE_LABELS[rol]}</option>)}
          </select>
        </label>
      </div>}
      {resolution}
    </div>
    <div className="ers-structure-actions">
      {!row.sabit && <>
        <button type="button" className="ers-icon-btn" data-ers-focus={`${row.kimlik}:yukari`} disabled={loadingDraft || !row.yukari}
          aria-label={`${label} bölümünü yukarı taşı`} title="Yukarı taşı" onKeyDown={preventRepeatedMove} onClick={() => onMove(-1)}><Icons.ArrowUp size={14} aria-hidden="true" /></button>
        <button type="button" className="ers-icon-btn is-down" data-ers-focus={`${row.kimlik}:asagi`} disabled={loadingDraft || !row.asagi}
          aria-label={`${label} bölümünü aşağı taşı`} title="Aşağı taşı" onKeyDown={preventRepeatedMove} onClick={() => onMove(1)}><Icons.ArrowUp size={14} aria-hidden="true" /></button>
      </>}
      {row.istegeBagli && <button type="button" role="switch" aria-checked={!row.kapali} disabled={loadingDraft && !row.kapali} data-ers-focus={`${row.kimlik}:dahil`}
        className={`ers-chip${row.kapali ? '' : ' is-active'}`} aria-label={`${label} bölümü raporda`} onClick={() => onToggle(row.kapali)}>
        {row.kapali ? <Icons.Minus size={12} aria-hidden="true" /> : <Icons.Check size={12} aria-hidden="true" />}{row.kapali ? 'Kapalı' : 'Raporda'}
      </button>}
      {row.ozel && <button type="button" className="ers-icon-btn is-danger" disabled={loadingDraft} data-ers-focus={`${row.kimlik}:kaldir`}
        aria-label={`${label} bölümünü kaldır`} title="Bölümü kaldır" onClick={onRemove}><Icons.Close size={14} aria-hidden="true" /></button>}
    </div>
  </li>;
}

function ResolutionPanel({ action, row, sources, shared, removesPreference, targets, onApply, onCancel, onFocus, onBlur, configurationDraftId }) {
  const id = useId();
  const [choice, setChoice] = useState(null);
  const [targetKey, setTargetKey] = useState('');
  const keyFor = (item) => item.ozel ? JSON.stringify([configurationDraftId, item.kimlik, item.baslik, item.amac, item.rol]) : item.kimlik;
  const target = targets.find((item) => keyFor(item) === targetKey);
  const label = row.gorunenBaslik || 'Başlıksız özel bölüm';
  const apply = () => onApply(!sources.length ? 'onayla' : choice === 'ata' ? { ata: target.kimlik } : choice);
  return <div className="ers-structure-resolve" role="group" aria-labelledby={`${id}-baslik`} onFocus={onFocus} onBlur={onBlur} onKeyDown={(event) => {
    if (event.key === 'Escape') { event.stopPropagation(); onCancel(); }
  }}>
    <p id={`${id}-baslik`}><Icons.Alert size={14} aria-hidden="true" /> “{label}” bölümünün {sources.length || shared ? 'kaynak atamaları değişecek.' : 'biçim tercihi kaldırılacak.'}
      {removesPreference && (sources.length > 0 || shared > 0) && ' Bölümün biçim tercihi de kaldırılacak.'}
      {sources.length > 0 && ` Yalnızca bu bölüme atanmış kaynaklar: ${sources.join(', ')}. Nasıl kullanılacaklarını seçin.`}
      {shared > 0 && ` ${shared} kaynağın bu bölümdeki ataması kaldırılır; diğer bölümlerdeki atamaları korunur.`}</p>
    {sources.length > 0 && <div className="ers-structure-resolve-options" role="radiogroup" aria-labelledby={`${id}-baslik`}>
      <label><input type="radio" name={`${id}-karar`} checked={choice === 'otomatik'} data-ers-focus={`${row.kimlik}:karar`} onChange={() => setChoice('otomatik')} /> Otomatik yerleştir</label>
      <label><input type="radio" name={`${id}-karar`} checked={choice === 'haric'} onChange={() => setChoice('haric')} /> Rapora dahil etme</label>
      <label><input type="radio" name={`${id}-karar`} checked={choice === 'ata'} disabled={!targets.length} onChange={() => setChoice('ata')} /> Başka bölüme ata</label>
      {choice === 'ata' && <select className="ers-select" aria-label="Kaynakların atanacağı bölüm" value={target?.kimlik ?? ''}
        onChange={(event) => {
          const selected = targets.find((item) => item.kimlik === event.target.value);
          setTargetKey(selected ? keyFor(selected) : '');
        }}>
        <option value="" disabled>Bölüm seçin</option>
        {targets.map((item) => <option key={item.kimlik} value={item.kimlik}>{item.gorunenBaslik || 'Başlıksız özel bölüm'}</option>)}
      </select>}
    </div>}
    <div className="ers-structure-confirm-actions">
      <button type="button" className="btn sm primary" onClick={apply} disabled={sources.length > 0 && (!choice || (choice === 'ata' && !target))}>
        <Icons.Check size={13} aria-hidden="true" /> {action === 'remove' ? 'Uygula ve bölümü kaldır' : 'Uygula ve bölümü kapat'}
      </button>
      <button type="button" className="btn sm" data-ers-focus={!sources.length ? `${row.kimlik}:karar` : undefined} onClick={onCancel}><Icons.Close size={13} aria-hidden="true" /> Vazgeç</button>
    </div>
  </div>;
}

function sourceLabel(item) {
  return item.kimlik === 'Y0' ? item.ad : `${item.ad} (${item.kimlik})`;
}

function SourceRow({ item, decision, rows, canCreate, editable, error, onDecision, onCreate }) {
  const id = useId();
  const selected = new Set(decision.bolumler);
  const empty = decision.karar === 'ata' && !selected.size;
  const choose = (value) => {
    if (value === 'ata') onDecision('ata', decision.karar === 'ata' ? decision.bolumler : []);
    else onDecision(value);
  };
  const toggle = (sectionId) => onDecision('ata', selected.has(sectionId)
    ? decision.bolumler.filter((value) => value !== sectionId) : [...decision.bolumler, sectionId]);
  const message = empty ? 'En az bir bölüm seçin ya da başka bir yerleşim kararı verin.' : error;
  return <li data-ers-kaynak={item.kimlik} className="ers-structure-source">
    <span className="ers-source-type" aria-hidden="true">{item.tur}</span>
    <div className="ers-structure-source-body">
      <div className="ers-structure-source-head">
        <strong className="ers-source-name" id={`${id}-ad`}>{sourceLabel(item)}</strong>
        <select className="ers-select" aria-labelledby={`${id}-ad ${id}-etiket`} value={decision.karar} data-ers-focus={`${item.kimlik}:yerlesim`}
          aria-invalid={Boolean(message) || undefined} aria-describedby={message ? `${id}-hata` : `${id}-ipucu`} onChange={(event) => choose(event.target.value)}>
          <option value="otomatik">Otomatik yerleştir</option>
          <option value="ata">Mevcut bölüme ata</option>
          <option value="haric">Rapora dahil etme</option>
        </select>
        <span className="ers-visually-hidden" id={`${id}-etiket`}>yerleşimi</span>
      </div>
      <button type="button" className="btn sm ers-source-create" onClick={onCreate} disabled={!canCreate}>
        <Icons.Plus size={13} aria-hidden="true" /> Özel bölüm oluştur ve ata<span className="ers-visually-hidden"> — {sourceLabel(item)}</span>
      </button>
      {decision.karar === 'ata' && <div className="ers-chips" role="group" aria-label={`${sourceLabel(item)} için bölümler`}>
        {rows.map((row) => {
          const on = selected.has(row.kimlik);
          return <button key={row.kimlik} type="button" className={`ers-chip${on ? ' is-active' : ''}`} aria-pressed={on} onClick={() => toggle(row.kimlik)}>
            {on && <Icons.Check size={12} aria-hidden="true" />}<span>{row.gorunenBaslik || 'Başlıksız özel bölüm'}</span>
          </button>;
        })}
      </div>}
      {message ? <small className="ers-field-error" id={`${id}-hata`} role="status">{message}</small>
        : <small className="ers-hint" id={`${id}-ipucu`}>{DECISION_HINTS[decision.karar]}{!editable && decision.karar === 'otomatik' ? ' Bölüme atama Özelleştirilmiş biçime geçirir.' : ''}</small>}
    </div>
  </li>;
}
