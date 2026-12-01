'use client';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Icons } from '../../../../components/icons';
import { useModalFocusTrap } from '../../../../hooks/useModalFocusTrap';
import { REPORT_REFINEMENT_ACTIONS, REPORT_REFINEMENT_REQUEST_MAX_CHARS } from '../../../../domain/ai/report/reportRefinementActions.js';
import { RICH_TEXT_LIMITS, richTextSectionKey, richTextSectionText } from '../../../../domain/ai/report/reportRichText.js';
import { refineStudioDraft } from './studioClient.js';
import { PROTECTED_BLOCK_AFTER, sectionNumber, studioErrorTitle } from './studioModel.js';
import {
  blockTypeAt,
  blocksFromDoc,
  clearFormattingCommand,
  createSectionEditor,
  editorCommands,
  findMatches,
  historyDepth,
  markActive,
  replaceAll,
  replaceEditorBlocks,
  replaceMatch,
  selectionInBlock,
  setBlockCommand,
  setFindQuery,
  toggleListCommand,
  toggleMarkCommand
} from './richTextEditor.js';
import { AppendixTable, DiffView, EvidenceItem, HeptagonMotion, KpiCards, OpenTaskChart, ProjectTable, SourceNote } from './StudioVisuals.jsx';

/**
 * Düzenle aşaması: belge tuvali, anahat, biçim araç çubuğu, bağlamsal kanıt/geçmiş paneli, bul-değiştir ve yöneticinin
 * açıkça istediği yapay zekâ düzeltmesi. Her anlatı bölümü ayrı ProseMirror düzenleyicisidir; sunucuya ait bloklar
 * düzenleyicilerin dışında korumalı gösterilir. Düzenlemeler üst bileşene kanonik zengin metin olarak bildirilir ve
 * sürümlü olarak kaydedilir; geç dönen düzeltme önerisi yeni düzenlemenin üzerine yazılamaz.
 */

const EMPTY_TOOLBAR = Object.freeze({ kalin: false, italik: false, alti_cizili: false, blok: 'paragraf', undo: 0, redo: 0 });

export default function StudioWorkspace({ draft, doc, onDocChange, readOnly, flushSave, onFailure, onRestore, onNext, announce }) {
  const views = useRef(new Map());
  const docRef = useRef(doc);
  const [active, setActive] = useState(doc.bolumler[0]?.kimlik ?? null);
  const activeRef = useRef(active);
  const [toolbar, setToolbar] = useState(EMPTY_TOOLBAR);
  const [focusMode, setFocusMode] = useState(false);
  const [panelTab, setPanelTab] = useState('kanit');
  const [panelOpen, setPanelOpen] = useState(false);
  const panelRef = useRef(null);
  const panelTriggerRef = useRef(null);
  const [find, setFind] = useState({ open: false, query: '', replace: '', index: -1 });
  const [refine, setRefine] = useState(null);
  const [outlineOpen, setOutlineOpen] = useState(false);

  // Dar görünümde panel bir çekmecedir: açılınca odak etkin sekmeye taşınır, Esc ile kapanınca tetikleyiciye döner.
  // Geniş görünümde panel yerleşimin parçasıdır ve odak yerinde kalır.
  useEffect(() => {
    const panel = panelRef.current;
    if (!panelOpen || !panel || getComputedStyle(panel).position !== 'fixed') return;
    panel.querySelector('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true });
  }, [panelOpen]);
  const closePanel = useCallback(() => {
    setPanelOpen(false);
    requestAnimationFrame(() => panelTriggerRef.current?.focus({ preventScroll: true }));
  }, []);
  const findInputRef = useRef(null);
  const toolbarFrame = useRef(0);

  useEffect(() => { docRef.current = doc; }, [doc]);
  useEffect(() => { activeRef.current = active; }, [active]);

  const sectionMeta = useMemo(() => new Map(draft.bolumler.map((section) => [section.kimlik, section])), [draft.bolumler]);
  const evidenceById = useMemo(() => new Map(draft.kanitlar.map((item) => [item.kimlik, item])), [draft.kanitlar]);

  const refreshToolbar = useCallback((view) => {
    if (toolbarFrame.current) cancelAnimationFrame(toolbarFrame.current);
    toolbarFrame.current = requestAnimationFrame(() => {
      toolbarFrame.current = 0;
      const depth = historyDepth(view.state);
      setToolbar({
        kalin: markActive(view.state, 'kalin'),
        italik: markActive(view.state, 'italik'),
        alti_cizili: markActive(view.state, 'alti_cizili'),
        blok: blockTypeAt(view.state),
        undo: depth.undo,
        redo: depth.redo
      });
    });
  }, []);
  useEffect(() => () => { if (toolbarFrame.current) cancelAnimationFrame(toolbarFrame.current); }, []);

  const emitSection = useCallback((sectionId, patch) => {
    const current = docRef.current;
    const next = { ...current, bolumler: current.bolumler.map((section) => (section.kimlik === sectionId ? { ...section, ...patch } : section)) };
    docRef.current = next;
    onDocChange(next);
  }, [onDocChange]);

  const activeView = () => views.current.get(activeRef.current) ?? null;
  const run = (command) => {
    const view = activeView();
    if (!view || readOnly) return;
    command(view.state, view.dispatch, view);
    view.focus();
  };

  // ---- bul ve değiştir (bütün bölüm düzenleyicilerinde)
  const allMatches = useMemo(() => {
    if (!find.open || !find.query) return [];
    const out = [];
    for (const section of doc.bolumler) {
      const view = views.current.get(section.kimlik);
      if (!view) continue;
      for (const match of findMatches(view.state.doc, find.query)) out.push({ ...match, sectionId: section.kimlik });
    }
    return out;
  }, [find.open, find.query, doc]);

  useEffect(() => {
    const current = allMatches[find.index] ?? null;
    for (const [sectionId, view] of views.current) {
      const localIndex = current && current.sectionId === sectionId
        ? allMatches.filter((match) => match.sectionId === sectionId).findIndex((match) => match.from === current.from)
        : -1;
      setFindQuery(view, find.open ? find.query : '', localIndex);
    }
    if (current) document.getElementById(`ers-sec-${current.sectionId}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [allMatches, find.index, find.open, find.query]);

  const openFind = useCallback(() => {
    setFind((state) => ({ ...state, open: true }));
    // Çubuk zaten açıksa yeniden render olmaz; odak doğrudan arama alanına taşınır.
    findInputRef.current?.focus({ preventScroll: true });
  }, []);
  // Bul/Değiştir açıldığı anda odak arama alanındadır (kısayol, araç çubuğu düğmesi ya da beyan alıntısından açılış).
  useEffect(() => {
    if (find.open) findInputRef.current?.focus({ preventScroll: true });
  }, [find.open]);

  useEffect(() => {
    const onKey = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLocaleLowerCase('tr-TR') === 'f' && event.target.closest?.('.ers-workspace')) {
        event.preventDefault();
        openFind();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [openFind]);

  const stepFind = (delta) => setFind((state) => ({ ...state, index: allMatches.length ? ((state.index + delta + allMatches.length) % allMatches.length) : -1 }));
  const replaceCurrent = () => {
    const current = allMatches[find.index];
    if (!current || readOnly) return;
    replaceMatch(views.current.get(current.sectionId), current, find.replace);
  };
  const replaceEverywhere = () => {
    if (readOnly || !find.query) return;
    let count = 0;
    for (const view of views.current.values()) count += replaceAll(view, find.query, find.replace);
    announce(`${count} eşleşme değiştirildi.`);
    setFind((state) => ({ ...state, index: -1 }));
  };

  // ---- yapay zekâ düzeltmesi
  const openRefine = (sectionId) => {
    const view = views.current.get(sectionId);
    const selection = view ? selectionInBlock(view) : null;
    setRefine({ sectionId, scope: selection ? 'secim' : 'bolum', selection, action: 'netlestir', request: '', status: 'idle', proposal: null, error: null, controller: null });
  };

  const requestRefine = async () => {
    if (!refine) return;
    await flushSave();
    const section = docRef.current.bolumler.find((item) => item.kimlik === refine.sectionId);
    const controller = new AbortController();
    const key = richTextSectionKey(section);
    setRefine((state) => ({ ...state, status: 'loading', error: null, controller, key }));
    const result = await refineStudioDraft(draft.kimlik, {
      surum: draft.surum,
      bolum: refine.sectionId,
      kapsam: refine.scope,
      eylem: refine.action,
      ...(refine.action === 'ozel' ? { istek: refine.request } : {}),
      ...(refine.scope === 'secim' ? { secim: refine.selection.text } : {})
    }, { signal: controller.signal });
    if (!result.ok) {
      if (result.code === 'REQUEST_CANCELLED') { setRefine((state) => state && ({ ...state, status: 'idle', controller: null })); return; }
      if (onFailure(result)) { setRefine(null); return; }
      setRefine((state) => state && ({ ...state, status: 'error', error: { title: studioErrorTitle(result.code), text: result.message }, controller: null }));
      return;
    }
    setRefine((state) => state && ({ ...state, status: 'ready', proposal: result.oneri, controller: null }));
    announce('Düzeltme önerisi hazır. Karşılaştırıp kabul edebilir ya da reddedebilirsiniz.');
  };

  const refineStale = (() => {
    if (!refine?.proposal) return false;
    const section = doc.bolumler.find((item) => item.kimlik === refine.sectionId);
    return richTextSectionKey(section) !== refine.key;
  })();

  const acceptRefine = () => {
    if (!refine?.proposal || refineStale) return;
    const view = views.current.get(refine.sectionId);
    if (!view) return;
    if (refine.scope === 'bolum') {
      replaceEditorBlocks(view, refine.proposal.oneri.paragraflar.map((text) => ({ tur: 'paragraf', parcalar: [{ metin: text }] })));
    } else {
      const { from, to, text } = refine.selection;
      // Seçim konumu değişmediyse yalnızca o pasaj değiştirilir; aksi hâlde öneri uygulanmaz (yeni düzenleme korunur).
      if (view.state.doc.textBetween(from, to, '') !== text) {
        setRefine((state) => ({ ...state, status: 'error', error: { title: 'Öneri artık uygulanamıyor', text: 'Seçili metin öneri istendikten sonra değişti. Yeni bir öneri isteyin.' } }));
        return;
      }
      const marks = view.state.doc.resolve(from).marksAcross(view.state.doc.resolve(to)) ?? [];
      view.dispatch(view.state.tr.replaceWith(from, to, view.state.schema.text(refine.proposal.oneri.metin, marks)));
    }
    announce('Öneri uygulandı. Bölümün incelemesi yenilenmelidir.');
    setRefine(null);
    view.focus();
  };

  const closeRefine = () => {
    refine?.controller?.abort();
    setRefine(null);
  };

  const scrollToSection = (sectionId) => {
    setActive(sectionId);
    setOutlineOpen(false);
    document.getElementById(`ers-sec-${sectionId}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };

  const activeTitle = sectionMeta.get(active)?.baslik ?? '';
  const editedCount = draft.bolumler.filter((section) => section.duzenlendi).length;

  return <div className={`ers-workspace${focusMode ? ' is-focus' : ''}${panelOpen ? ' has-panel' : ''}`}>
    <aside className={`ers-outline${outlineOpen ? ' is-open' : ''}`} aria-label="Belge anahattı">
      <div className="ers-outline-head"><span>Anahat</span><span className="ers-outline-count">{editedCount ? `${editedCount} düzenlendi` : 'Model taslağı'}</span></div>
      <ol className="ers-outline-list">
        {doc.bolumler.map((section, index) => {
          const meta = sectionMeta.get(section.kimlik);
          return <li key={section.kimlik}>
            <button type="button" className={`ers-outline-item${active === section.kimlik ? ' is-active' : ''}`} onClick={() => scrollToSection(section.kimlik)}
              aria-current={active === section.kimlik ? 'location' : undefined}>
              <span className="ers-outline-num">{sectionNumber(index)}</span>
              <span className="ers-outline-title">{meta?.baslik}</span>
              <span className="ers-outline-flags">
                {meta?.duzenlendi && <span className="ers-flag is-edited" title="Yönetici düzenledi"><Icons.Edit size={11} aria-hidden="true" /><span className="ers-visually-hidden">düzenlendi</span></span>}
                {meta?.incelendi && <span className="ers-flag is-reviewed" title="İncelendi"><Icons.Check size={11} aria-hidden="true" /><span className="ers-visually-hidden">incelendi</span></span>}
              </span>
            </button>
          </li>;
        })}
      </ol>
      <div className="ers-outline-protected" aria-label="Korumalı bileşenler">
        <span className="ers-outline-subhead"><Icons.Shield size={11} aria-hidden="true" /> Korumalı bileşenler</span>
        <ul>
          {draft.sunum.kartlar.length > 0 && <li>Gösterge kartları</li>}
          {draft.sunum.sekil1 && <li>Şekil 1</li>}
          {draft.sunum.tablo1 && <li>Tablo 1</li>}
          <li>Kaynak ve Yöntem Notu</li>
          {draft.sunum.ekler && <li>Ekler</li>}
        </ul>
      </div>
    </aside>

    <div className="ers-canvas">
      {/* Araç çubuğu ve Bul/Değiştir aynı yapışkan başlıkta durur: belgenin herhangi bir yerinde açılan arama görünür kalır. */}
      <div className="ers-canvas-chrome">
      <div className="ers-toolbar" role="toolbar" aria-label="Biçim araç çubuğu" aria-controls={active ? `ers-editor-${active}` : undefined}>
        <button type="button" className="ers-tool ers-outline-trigger" onClick={() => setOutlineOpen((value) => !value)} aria-expanded={outlineOpen} aria-label="Anahattı göster">
          <Icons.Menu size={15} aria-hidden="true" />
        </button>
        <div className="ers-tool-group" role="group" aria-label="Blok biçimi">
          <ToolButton label="Paragraf" shortcut="Ctrl+Alt+0" active={toolbar.blok === 'paragraf'} disabled={readOnly} onRun={() => run(setBlockCommand('paragraf'))}><span className="ers-tool-text">Paragraf</span></ToolButton>
          <ToolButton label="Alt başlık" shortcut="Ctrl+Alt+2" active={toolbar.blok === 'alt_baslik'} disabled={readOnly} onRun={() => run(setBlockCommand('alt_baslik'))}><span className="ers-tool-text">Alt başlık</span></ToolButton>
        </div>
        <div className="ers-tool-group" role="group" aria-label="Metin biçimi">
          <ToolButton label="Kalın" shortcut="Ctrl+B" active={toolbar.kalin} disabled={readOnly} onRun={() => run(toggleMarkCommand('kalin'))}><strong className="ers-tool-glyph">K</strong></ToolButton>
          <ToolButton label="İtalik" shortcut="Ctrl+I" active={toolbar.italik} disabled={readOnly} onRun={() => run(toggleMarkCommand('italik'))}><em className="ers-tool-glyph">İ</em></ToolButton>
          <ToolButton label="Altı çizili" shortcut="Ctrl+U" active={toolbar.alti_cizili} disabled={readOnly} onRun={() => run(toggleMarkCommand('alti_cizili'))}><u className="ers-tool-glyph">A</u></ToolButton>
        </div>
        <div className="ers-tool-group" role="group" aria-label="Listeler">
          <ToolButton label="Madde imli liste" shortcut="Ctrl+Shift+8" active={toolbar.blok === 'madde'} disabled={readOnly} onRun={() => run(toggleListCommand('madde'))}><BulletGlyph /></ToolButton>
          <ToolButton label="Numaralı liste" shortcut="Ctrl+Shift+7" active={toolbar.blok === 'numara'} disabled={readOnly} onRun={() => run(toggleListCommand('numara'))}><NumberGlyph /></ToolButton>
          <ToolButton label="Biçimi temizle" shortcut="Ctrl+\" disabled={readOnly} onRun={() => run(clearFormattingCommand)}><Icons.Close size={14} aria-hidden="true" /></ToolButton>
        </div>
        <div className="ers-tool-group" role="group" aria-label="Geçmiş">
          <ToolButton label="Geri al" shortcut="Ctrl+Z" disabled={readOnly || !toolbar.undo} onRun={() => run(editorCommands.undo)}><Icons.ArrowLeft size={14} aria-hidden="true" /></ToolButton>
          <ToolButton label="Yinele" shortcut="Ctrl+Y" disabled={readOnly || !toolbar.redo} onRun={() => run(editorCommands.redo)}><Icons.ArrowRight size={14} aria-hidden="true" /></ToolButton>
        </div>
        <span className="ers-tool-spacer" />
        <ToolButton label="Bul ve değiştir" shortcut="Ctrl+F" active={find.open} onRun={() => (find.open ? setFind((state) => ({ ...state, open: false })) : openFind())}><Icons.Search size={14} aria-hidden="true" /></ToolButton>
        <button type="button" className="ers-tool ers-tool-ai" disabled={readOnly || !active} onMouseDown={(event) => event.preventDefault()} onClick={() => openRefine(active)}
          title="Etkin bölüm ya da seçili metin için Bilgin'den düzeltme önerisi iste">
          <Icons.Wand size={14} aria-hidden="true" /><span className="ers-tool-text">Bilgin ile düzelt</span>
        </button>
        <ToolButton label={focusMode ? 'Odak kipinden çık' : 'Odak kipi'} active={focusMode} onRun={() => setFocusMode((value) => !value)}>
          {focusMode ? <Icons.Minimize size={14} aria-hidden="true" /> : <Icons.Maximize size={14} aria-hidden="true" />}
        </ToolButton>
        <button ref={panelTriggerRef} type="button" className="ers-tool ers-panel-trigger" onClick={() => setPanelOpen((value) => !value)} aria-expanded={panelOpen} aria-controls="ers-context-panel">
          <Icons.Columns size={14} aria-hidden="true" /><span className="ers-tool-text">Kanıt</span>
        </button>
      </div>

      {find.open && <div className="ers-find" role="search" aria-label="Bul ve değiştir">
        <label className="ers-find-field"><Icons.Search size={13} aria-hidden="true" /><span className="ers-visually-hidden">Bul</span>
          <input ref={findInputRef} type="search" value={find.query} placeholder="Bul" onChange={(event) => setFind((state) => ({ ...state, query: event.target.value, index: event.target.value ? 0 : -1 }))}
            onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); stepFind(event.shiftKey ? -1 : 1); } if (event.key === 'Escape') setFind((state) => ({ ...state, open: false })); }} />
        </label>
        <span className="ers-find-count" aria-live="polite">{find.query ? (allMatches.length ? `${Math.max(0, find.index) + 1}/${allMatches.length}` : 'Sonuç yok') : ''}</span>
        <button type="button" className="ers-tool" onClick={() => stepFind(-1)} disabled={!allMatches.length} aria-label="Önceki eşleşme"><Icons.ChevronUp size={14} /></button>
        <button type="button" className="ers-tool" onClick={() => stepFind(1)} disabled={!allMatches.length} aria-label="Sonraki eşleşme"><Icons.ChevronDown size={14} /></button>
        {!readOnly && <>
          <label className="ers-find-field"><span className="ers-visually-hidden">Şununla değiştir</span>
            <input type="text" value={find.replace} placeholder="Şununla değiştir" onChange={(event) => setFind((state) => ({ ...state, replace: event.target.value }))} />
          </label>
          <button type="button" className="btn sm" onClick={replaceCurrent} disabled={find.index < 0}>Değiştir</button>
          <button type="button" className="btn sm" onClick={replaceEverywhere} disabled={!allMatches.length}>Tümünü değiştir</button>
        </>}
        <button type="button" className="ers-tool" onClick={() => setFind((state) => ({ ...state, open: false }))} aria-label="Bul ve değiştiri kapat"><Icons.Close size={14} /></button>
      </div>}
      </div>

      <article className="ers-paper" aria-label="Rapor belgesi">
        <header className="ers-paper-head">
          <span className="ers-paper-kicker">{draft.rapor.raporTuru}</span>
          <h3 className="ers-paper-title">{draft.rapor.baslik || 'Yönetici Değerlendirmesi ve Dönem Özeti'}</h3>
          <p className="ers-paper-meta">{draft.rapor.donem} · {draft.rapor.kapsam} · Veri anı {draft.rapor.veriAni}</p>
          {readOnly && <p className="ers-paper-readonly"><Icons.Shield size={12} aria-hidden="true" /> Salt okunur: taslak artık düzenlenemiyor.</p>}
          {!readOnly && draft.durum === 'onaylandi' && <p className="ers-paper-readonly is-approved"><Icons.Check size={12} aria-hidden="true" /> Bu taslak onaylı. Metni değiştirirseniz onay düşer ve değişen bölümler yeniden incelenmelidir.</p>}
        </header>
        {doc.bolumler.map((section, index) => {
          const meta = sectionMeta.get(section.kimlik);
          const after = PROTECTED_BLOCK_AFTER[section.kimlik];
          return <section key={section.kimlik} id={`ers-sec-${section.kimlik}`} className={`ers-doc-section${active === section.kimlik ? ' is-active' : ''}`}
            aria-labelledby={`ers-h-${section.kimlik}`}>
            <div className="ers-doc-heading-row">
              <h4 className="ers-doc-heading" id={`ers-h-${section.kimlik}`}><span className="ers-doc-num">{sectionNumber(index)}</span>{meta?.baslik}</h4>
              <span className="ers-doc-badges">
                {meta?.duzenlendi && <span className="ers-badge is-edited">Yönetici düzenledi</span>}
                {!meta?.duzenlendi && <span className="ers-badge is-model">Model taslağı</span>}
                {meta?.incelendi && <span className="ers-badge is-reviewed">İncelendi</span>}
              </span>
            </div>
            <SectionEditor section={section} label={`${meta?.baslik ?? 'Bölüm'} metni`} editable={!readOnly}
              onBlocks={(blocks) => emitSection(section.kimlik, { bloklar: blocks })}
              onView={(view) => (view ? views.current.set(section.kimlik, view) : views.current.delete(section.kimlik))}
              onActivate={(view) => { setActive(section.kimlik); refreshToolbar(view); }} onSelection={refreshToolbar} />
            {section.bloklar.length === 0 && <p className="ers-hint ers-section-empty">{meta?.zorunlu ? 'Zorunlu bölüm boş bırakılamaz; kaydetmeden önce metin ekleyin.' : 'Boş isteğe bağlı bölüm belgeden başlığıyla birlikte kaldırılır.'}</p>}
            {after === 'kartlar' && <KpiCards cards={draft.sunum.kartlar} />}
            {section.kimlik === 'yonetici_degerlendirmesi' && <HighlightEditor value={section.one_cikan_tespit} readOnly={readOnly}
              onChange={(value) => emitSection(section.kimlik, { one_cikan_tespit: value })} />}
            {after === 'sekil1' && <OpenTaskChart chart={draft.sunum.sekil1} />}
            {after === 'tablo1' && <ProjectTable table={draft.sunum.tablo1} />}
          </section>;
        })}
        <SourceNote text={draft.sunum.kaynakNotu} />
        <AppendixTable appendix={draft.sunum.ekler} />
        <p className="ers-paper-foot">Tarayıcı önizlemesidir; Word sayfalamasını birebir göstermez. Son belge onaydan sonra kurumsal şablonla üretilir.</p>
      </article>
      <div className="ers-next">
        <button type="button" className="btn primary" onClick={onNext}>İncelemeye geç <Icons.ArrowRight size={14} aria-hidden="true" /></button>
      </div>
    </div>

    <aside ref={panelRef} id="ers-context-panel" className="ers-panel" aria-label="Bağlamsal panel"
      onKeyDown={(event) => { if (event.key === 'Escape' && panelOpen) { event.stopPropagation(); closePanel(); } }}>
      <div className="ers-panel-tabs" role="tablist" aria-label="Panel">
        {[['kanit', 'Kanıt'], ['gecmis', 'Geçmiş']].map(([id, label]) => <button key={id} type="button" role="tab" id={`ers-ptab-${id}`}
          aria-selected={panelTab === id} aria-controls={`ers-ppanel-${id}`} tabIndex={panelTab === id ? 0 : -1} className={panelTab === id ? 'is-active' : ''}
          onClick={() => setPanelTab(id)} onKeyDown={(event) => { if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') setPanelTab(panelTab === 'kanit' ? 'gecmis' : 'kanit'); }}>{label}</button>)}
        <button type="button" className="icon-btn ers-panel-close" onClick={closePanel} aria-label="Paneli kapat"><Icons.Close size={14} /></button>
      </div>
      {panelTab === 'kanit' && <div role="tabpanel" id="ers-ppanel-kanit" aria-labelledby="ers-ptab-kanit" className="ers-panel-body">
        <EvidencePanel title={activeTitle} meta={sectionMeta.get(active)} evidenceById={evidenceById}
          claims={draft.iddialar.filter((claim) => claim.bolum === active)}
          onFindQuote={(quote) => { setFind({ open: true, query: quote, replace: '', index: 0 }); }} />
      </div>}
      {panelTab === 'gecmis' && <div role="tabpanel" id="ers-ppanel-gecmis" aria-labelledby="ers-ptab-gecmis" className="ers-panel-body">
        <HistoryPanel draft={draft} readOnly={readOnly} onRestore={onRestore} />
      </div>}
    </aside>

    {refine && <RefineDialog refine={refine} setRefine={setRefine} draft={draft} doc={doc} stale={refineStale}
      onRequest={requestRefine} onAccept={acceptRefine} onClose={closeRefine} />}
  </div>;
}

function ToolButton({ label, shortcut, active = false, disabled = false, onRun, children }) {
  return <button type="button" className={`ers-tool${active ? ' is-active' : ''}`} aria-pressed={active} aria-label={label} title={shortcut ? `${label} (${shortcut})` : label}
    disabled={disabled} onMouseDown={(event) => event.preventDefault()} onClick={onRun}>{children}</button>;
}

function BulletGlyph() {
  return <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><circle cx="3" cy="4" r="1.3" fill="currentColor" /><circle cx="3" cy="8" r="1.3" fill="currentColor" /><circle cx="3" cy="12" r="1.3" fill="currentColor" />
    <path d="M6 4h8M6 8h8M6 12h8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>;
}

function NumberGlyph() {
  return <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><text x="0.5" y="5.5" fontSize="5" fill="currentColor" fontWeight="700">1</text><text x="0.5" y="9.5" fontSize="5" fill="currentColor" fontWeight="700">2</text>
    <text x="0.5" y="13.5" fontSize="5" fill="currentColor" fontWeight="700">3</text><path d="M6 4h8M6 8h8M6 12h8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>;
}

/** Tek bölüm düzenleyicisi: görünüm bir kez kurulur; dış içerik değişirse geri alınabilir tek işlemle uygulanır. */
function SectionEditor({ section, label, editable, onBlocks, onView, onActivate, onSelection }) {
  const mountRef = useRef(null);
  const viewRef = useRef(null);
  const lastKey = useRef(richTextSectionKey(section));
  const callbacks = useRef({ onBlocks, onActivate, onSelection, editable });
  callbacks.current = { onBlocks, onActivate, onSelection, editable };

  useLayoutEffect(() => {
    const view = createSectionEditor(mountRef.current, {
      blocks: section.bloklar,
      label,
      editable: () => callbacks.current.editable,
      onDocChange: (current) => {
        const blocks = blocksFromDoc(current.state.doc);
        lastKey.current = richTextSectionKey({ ...section, bloklar: blocks });
        callbacks.current.onBlocks(blocks);
      },
      onSelection: (current) => callbacks.current.onSelection(current),
      onFocus: (current) => callbacks.current.onActivate(current)
    });
    view.dom.id = `ers-editor-${section.kimlik}`;
    viewRef.current = view;
    onView(view);
    return () => { onView(null); view.destroy(); viewRef.current = null; };
    // Görünüm bölüm kimliği başına bir kez kurulur; içerik değişimleri aşağıdaki etkiyle uygulanır.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section.kimlik]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const key = richTextSectionKey(section);
    if (key !== lastKey.current && key !== richTextSectionKey({ ...section, bloklar: blocksFromDoc(view.state.doc) })) {
      lastKey.current = key;
      replaceEditorBlocks(view, section.bloklar);
    }
  }, [section]);

  useEffect(() => { viewRef.current?.setProps({ editable: () => editable }); }, [editable]);

  return <div className="ers-editor" ref={mountRef} />;
}

/** Öne çıkan tespit: kısa, tek satırlık düz metin (kurumsal vurgu notu biçimi). */
function HighlightEditor({ value, readOnly, onChange }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    node.style.height = 'auto';
    node.style.height = `${node.scrollHeight}px`;
  }, [value]);
  return <div className="ers-highlight">
    <label className="ers-highlight-label" htmlFor="ers-highlight-input">Öne Çıkan Tespit</label>
    <textarea id="ers-highlight-input" ref={ref} className="ers-highlight-input" rows={1} maxLength={RICH_TEXT_LIMITS.maxHighlightChars} readOnly={readOnly}
      value={value ?? ''} placeholder="Tek cümlelik en önemli tespit (isteğe bağlı)"
      onChange={(event) => onChange(event.target.value.replace(/[\r\n]+/gu, ' ') || null)}
      onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault(); }} />
  </div>;
}


function EvidencePanel({ title, meta, evidenceById, claims, onFindQuote }) {
  if (!meta) return <p className="ers-hint">Bir bölüme tıklayın; o bölümün kanıtları burada görünür.</p>;
  const items = meta.kanitlar.map((id) => evidenceById.get(id)).filter(Boolean);
  const words = meta.sozcuk ?? 0;
  const [min, max] = meta.sozcukAraligi ?? [0, 0];
  return <div className="ers-evidence">
    <div className="ers-evidence-head">
      <span className="ers-evidence-kicker">Etkin bölüm</span>
      <strong>{title}</strong>
      <span className={`ers-words${max && words > max ? ' is-over' : ''}`}>{words} sözcük{max ? ` · plan ${min}–${max}` : ''}</span>
    </div>
    {meta.aciklamalar.length > 0 && <section className="ers-evidence-block">
      <h5>Bu bölümde karşılanması gereken açıklamalar</h5>
      <ul className="ers-disclosures">{meta.aciklamalar.map((item) => <li key={item.kimlik}><Icons.Shield size={11} aria-hidden="true" />{item.etiket}</li>)}</ul>
    </section>}
    {claims.length > 0 && <section className="ers-evidence-block">
      <h5>Yazarın kanıt beyanları</h5>
      <p className="ers-hint">Yazarın beyanıdır; bağımsız doğrulama değildir. Alıntıya tıklayarak metinde bulun.</p>
      <ul className="ers-claims">{claims.slice(0, 30).map((claim, index) => <li key={index}>
        <button type="button" className="ers-claim" onClick={() => onFindQuote(claim.alinti)}>
          <span className={`ers-claim-class is-${claim.sinif}`}>{claim.sinif === 'nesnel_olgu' ? 'Olgu' : claim.sinif === 'desteklenen_yorum' ? 'Yorum' : 'Dil'}</span>
          <span className="ers-claim-quote">“{claim.alinti}”</span>
          <span className="ers-claim-refs">{claim.kanitlar.join(', ')}</span>
        </button>
      </li>)}</ul>
    </section>}
    <section className="ers-evidence-block">
      <h5>İlgili yetkili kanıt <span className="ers-count">{items.length}</span></h5>
      {!items.length && <p className="ers-hint">Bu bölüm için ayrılmış kanıt yok.</p>}
      <ul className="ers-evidence-list">{items.slice(0, 60).map((item) => <li key={item.kimlik}><EvidenceItem item={item} /></li>)}</ul>
    </section>
    {meta.duzenlendi && <p className="ers-hint"><Icons.Edit size={12} aria-hidden="true" /> Bu bölüm düzenlendi: yazarın bu bölüm için beyanları ve önceki inceleme düzenlenen metne taşınmaz.</p>}
  </div>;
}

const REASON_LABELS = Object.freeze({ olusturma: 'Model taslağı', elle: 'Elle düzenleme', geri_yukleme: 'Geri yükleme' });

function HistoryPanel({ draft, readOnly, onRestore }) {
  const revisions = [...(draft.revizyonlar ?? [])].reverse();
  return <div className="ers-history">
    <p className="ers-hint">Bu oturumdaki son {revisions.length} sürüm geçici olarak tutulur; kalıcı sürüm geçmişi yoktur.</p>
    <ol className="ers-history-list">{revisions.map((revision) => <li key={revision.surum} className={revision.surum === draft.surum ? 'is-current' : ''}>
      <span className="ers-history-ver">Sürüm {revision.surum}</span>
      <span className="ers-history-meta"><span>{REASON_LABELS[revision.neden] ?? revision.neden}</span> · <span>{new Date(revision.an).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}</span>
        {revision.bolumler.length ? <> · <span>{revision.bolumler.length} bölüm</span></> : null}</span>
      {revision.surum === draft.surum ? <span className="ers-badge is-reviewed">Güncel</span>
        : !readOnly && <button type="button" className="btn sm" onClick={() => {
          if (window.confirm(`Sürüm ${revision.surum} geri yüklensin mi? Geri yükleme yeni bir sürüm oluşturur; değişen bölümlerin incelemesi düşer.`)) onRestore(revision.surum);
        }}>Geri yükle</button>}
    </li>)}</ol>
  </div>;
}

function RefineDialog({ refine, setRefine, draft, doc, stale, onRequest, onAccept, onClose }) {
  const containerRef = useRef(null);
  const firstRef = useRef(null);
  useModalFocusTrap({ containerRef, initialFocusRef: firstRef, onClose, priority: 500 });
  const section = doc.bolumler.find((item) => item.kimlik === refine.sectionId);
  const meta = draft.bolumler.find((item) => item.kimlik === refine.sectionId);
  const before = refine.scope === 'secim' ? refine.selection?.text ?? '' : richTextSectionText(section);
  const after = refine.proposal ? (refine.scope === 'secim' ? refine.proposal.oneri.metin : refine.proposal.oneri.paragraflar.join('\n\n')) : '';
  const remaining = refine.proposal?.model?.kalanDuzeltme ?? draft.model.kalanDuzeltme;
  const loading = refine.status === 'loading';
  const canRequest = !loading && (refine.action !== 'ozel' || refine.request.trim()) && remaining > 0;
  return <div className="ers-modal-backdrop">
    <div ref={containerRef} className="ers-modal" role="dialog" aria-modal="true" aria-labelledby="ers-refine-title">
      <header className="ers-modal-head">
        <span className="ers-modal-icon" aria-hidden="true"><Icons.Wand size={16} /></span>
        <div><h3 id="ers-refine-title">Bilgin ile düzelt</h3><p>{meta?.baslik}</p></div>
        <button ref={firstRef} type="button" className="icon-btn" onClick={onClose} aria-label="Kapat"><Icons.Close size={15} /></button>
      </header>
      {!refine.proposal && <div className="ers-modal-body">
        <fieldset className="ers-group">
          <legend>Kapsam</legend>
          <div className="ers-segmented" role="radiogroup">
            <label className={`ers-segment${refine.scope === 'bolum' ? ' is-active' : ''}`}><input type="radio" name="ers-refine-scope" checked={refine.scope === 'bolum'} onChange={() => setRefine((state) => ({ ...state, scope: 'bolum' }))} disabled={loading} /><span>Bölümün tamamı</span></label>
            <label className={`ers-segment${refine.scope === 'secim' ? ' is-active' : ''}${!refine.selection ? ' is-disabled' : ''}`}><input type="radio" name="ers-refine-scope" checked={refine.scope === 'secim'} disabled={!refine.selection || loading} onChange={() => setRefine((state) => ({ ...state, scope: 'secim' }))} /><span>Seçili metin</span></label>
          </div>
          {!refine.selection && <p className="ers-hint">Pasaj düzeltmek için önce metinde tek paragraf içinde bir bölüm seçin.</p>}
          {refine.scope === 'secim' && refine.selection && <blockquote className="ers-ev-note">{refine.selection.text}</blockquote>}
        </fieldset>
        <fieldset className="ers-group">
          <legend>Düzeltme</legend>
          <div className="ers-action-grid" role="radiogroup">
            {Object.entries(REPORT_REFINEMENT_ACTIONS).map(([id, action]) => <label key={id} className={`ers-action${refine.action === id ? ' is-active' : ''}`}>
              <input type="radio" name="ers-refine-action" checked={refine.action === id} disabled={loading} onChange={() => setRefine((state) => ({ ...state, action: id }))} />
              <span>{action.etiket}</span>
            </label>)}
          </div>
          {refine.action === 'ozel' && <label className="ers-field">
            <span className="ers-field-head"><span className="ers-field-label">İsteğiniz</span><span className="ers-field-hint">{Array.from(refine.request).length}/{REPORT_REFINEMENT_REQUEST_MAX_CHARS}</span></span>
            <textarea className="ers-textarea" rows={2} maxLength={REPORT_REFINEMENT_REQUEST_MAX_CHARS} value={refine.request} disabled={loading}
              onChange={(event) => setRefine((state) => ({ ...state, request: event.target.value.replace(/[\r\n]+/gu, ' ') }))}
              placeholder="Örn. İkinci paragrafı yönetim kararı gerektiren konuya odakla." />
            <small className="ers-hint">Yalnızca üslup ve vurgu için uygulanır; yeni olgu ekletemez.</small>
          </label>}
        </fieldset>
        {refine.status === 'error' && <p className="ers-field-error" role="alert"><Icons.Alert size={13} aria-hidden="true" /> <strong>{refine.error.title}.</strong> {refine.error.text}</p>}
        {loading && <div className="ers-refine-loading" role="status"><HeptagonMotion phase={3} /><span>Bilgin öneri hazırlıyor…</span></div>}
      </div>}
      {refine.proposal && <div className="ers-modal-body">
        <DiffView before={before} after={after} labelBefore="Mevcut metin" labelAfter="Bilgin önerisi" />
        <p className="ers-hint">Öneri yalnızca bu bölümün yetkili kanıtıyla hazırlandı ve bağımsız olgu doğrulaması değildir. {refine.scope === 'bolum' ? 'Kabul ederseniz bölümdeki biçimler düz paragraflara dönüşür.' : ''} Kabul edilen metin yönetici düzenlemesi sayılır ve bölüm yeniden incelenmelidir.</p>
        {stale && <p className="ers-field-error" role="alert"><Icons.Alert size={13} aria-hidden="true" /> Bölüm öneri istendikten sonra değişti; yeni düzenlemeniz korunsun diye öneri uygulanamaz.</p>}
      </div>}
      <footer className="ers-modal-foot">
        <span className="ers-modal-note">{refine.proposal ? 'Bir model çağrısı yapıldı.' : `Tek model çağrısı yapılır · kalan hak ${remaining}`}</span>
        {!refine.proposal && <>
          <button type="button" className="btn" onClick={onClose}>{loading ? 'İptal et' : 'Vazgeç'}</button>
          <button type="button" className="btn primary" onClick={onRequest} disabled={!canRequest}><Icons.Sparkles size={14} aria-hidden="true" /> Öneri iste</button>
        </>}
        {refine.proposal && <>
          <button type="button" className="btn" onClick={onClose}>Reddet</button>
          <button type="button" className="btn primary" onClick={onAccept} disabled={stale}><Icons.Check size={14} aria-hidden="true" /> Öneriyi uygula</button>
        </>}
      </footer>
    </div>
  </div>;
}
