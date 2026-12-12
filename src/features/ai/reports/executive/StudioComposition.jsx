'use client';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icons } from '../../../../components/icons';
import {
  buildMeasureComponentData,
  componentConversionOptions,
  effectiveLayout,
  layoutDerivationKey,
  materializeLayoutEntry,
  nextLayoutId,
  placeLayoutEntry,
  REPORT_LAYOUT_CHART_LABELS,
  REPORT_LAYOUT_DATA_TYPES,
  ReportLayoutError,
  stepLayoutEntry
} from '../../../../domain/ai/report/reportCompositionEditing.js';
import {
  formatReportMeasure,
  REPORT_COMPONENT_TYPE_LABELS,
  REPORT_HIGHLIGHT_LABELS,
  reportCompositionCaptions,
  reportSourceLabel
} from '../../../../domain/ai/report/reportComponentComposition.js';
import { parseRichTextLayoutId, RICH_TEXT_LAYOUT_LIMITS } from '../../../../domain/ai/report/reportRichText.js';
import { COMPONENT_DRAG_TYPE } from './richTextEditor.js';
import { ReportComponent } from './StudioComponents.jsx';

/**
 * Bilgin 4I-E4A — Stüdyoda etkileşimli kompozisyon. Bileşenler anlatının içinde, paragraf sınırlarında çizilir; yönetici
 * seçer, taşır (sürükle-bırak, düğme, Alt+Ok), dönüştürür, yeniden adlandırır, kaldırır ve ekler. Bütün işlemler aynı
 * saf düzen işlevlerini çağırır ve zengin metin belgesinin `bilesenler` alanını günceller; kayıt mevcut otomatik kayıt,
 * revizyon ve onay yaşam döngüsünden geçer. İstemci değer göndermez: önizleme yetkili taslak bileşenlerinden ve
 * sunucunun çözdüğü ölçü kataloğundan aynı saf işlevle kurulur, kayıtta sunucu yeniden kurar ve doğrular.
 */

const TYPE_LABEL = (type) => REPORT_COMPONENT_TYPE_LABELS[type] ?? type;
const HIGHLIGHT_KINDS = ['tespit', 'risk', 'karar_ihtiyaci', 'bilgi'];
const NO_LIST = Object.freeze([]);

function payloadRefs(type, data) {
  const refs = [];
  const add = (list) => { for (const ref of list ?? []) if (!refs.includes(ref)) refs.push(ref); };
  const cell = (value) => { if (value?.tur === 'deger') add(value.kanitlar); };
  if (type === 'tablo') for (const row of data.satirlar) { row.hucreler.forEach(cell); add(row.kanitlar); }
  else if (type === 'grafik') for (const series of data.seriler) series.noktalar.forEach((point) => cell(point.olcu));
  else if (type === 'gosterge_karti') data.kartlar.forEach((card) => cell(card.olcu));
  else if (type === 'madde_listesi' || type === 'numarali_liste') data.ogeler.forEach((item) => add(item.kanitlar));
  else if (type === 'vurgu_kutusu') add(data.kanitlar);
  return refs;
}

function sameEntry(left, right) {
  return left.kimlik === right.kimlik && left.konum === right.konum && JSON.stringify(left.kaynak) === JSON.stringify(right.kaynak)
    && (left.baslik ?? null) === (right.baslik ?? null) && (left.cizim ?? null) === (right.cizim ?? null);
}

/** Düzen işlemleri ve önizleme durumu. `enabled` yalnızca bileşenli taslakta doğrudur. */
export function useCompositionEditing({ draft, doc, docRef, emitSection, readOnly, announce, onEdit = null }) {
  const layoutData = draft.duzen ?? null;
  const enabled = Boolean(layoutData) && Boolean(draft.kompozisyon);
  const draftComponents = useMemo(() => new Map((layoutData?.taslakBilesenleri ?? []).map((item) => [item.bilesen.kimlik, item.bilesen])), [layoutData]);
  const conversions = useMemo(() => new Map((layoutData?.taslakBilesenleri ?? []).map((item) => [item.bilesen.kimlik, item.donusumler])), [layoutData]);
  const bySection = useMemo(() => {
    const out = new Map();
    for (const item of layoutData?.taslakBilesenleri ?? []) out.set(item.bolum, [...(out.get(item.bolum) ?? []), item.bilesen]);
    return out;
  }, [layoutData]);
  const measures = useMemo(() => new Map((layoutData?.olcuKatalogu ?? []).map((entry) => [entry.kimlik, entry])), [layoutData]);
  const permissions = useMemo(() => new Map((layoutData?.izinler ?? []).map((entry) => [entry.bolum, new Map(entry.izinli.map((choice) => [choice.tur, choice.en_cok]))])), [layoutData]);
  const serverBlocks = useMemo(() => new Map((draft.kompozisyon?.bolumler ?? []).flatMap((section) => section.bloklar
    .filter((block) => block.icerik === 'bilesen').map((block) => [block.kimlik, block]))), [draft.kompozisyon]);
  const given = useRef(null);
  if (!given.current || given.current.source !== layoutData) given.current = { source: layoutData, ids: new Set(layoutData?.kimlikler ?? []) };
  const [selected, setSelected] = useState(null);

  const layoutOf = useCallback((section) => (enabled ? effectiveLayout(section, bySection.get(section.kimlik)) : NO_LIST), [bySection, enabled]);

  // Önizleme: her düzen girdisi için aday bileşen. Sunucunun aynı türetimdeki bloğu varsa o (otoritatif) kullanılır.
  const previews = useMemo(() => {
    const out = new Map();
    if (!enabled) return out;
    for (const section of doc.bolumler) {
      for (const entry of layoutOf(section)) {
        const server = serverBlocks.get(entry.kimlik);
        const plain = entry.kaynak.tur === 'taslak' && entry.kaynak.bilesen === entry.kimlik && entry.baslik == null && entry.cizim == null;
        if (server && plain) { out.set(entry.kimlik, { entry, section: section.kimlik, component: server }); continue; }
        try {
          const candidate = materializeLayoutEntry(entry, { draftComponents, measures });
          out.set(entry.kimlik, { entry, section: section.kimlik, component: { ...candidate, kaynaklar: payloadRefs(candidate.tur, candidate.veri) } });
        } catch (error) {
          if (!(error instanceof ReportLayoutError)) throw error;
          out.set(entry.kimlik, { entry, section: section.kimlik, component: null, error: error.reason });
        }
      }
    }
    return out;
  }, [doc.bolumler, draftComponents, enabled, layoutOf, measures, serverBlocks]);

  // Tablo ve şekil numaraları önizleme sırasından (Word ile aynı kural: bölüm sırası, serbest bileşenler, sabit bloklar).
  const captions = useMemo(() => {
    if (!enabled) return reportCompositionCaptions(draft.kompozisyon);
    const docSections = new Map(doc.bolumler.map((section) => [section.kimlik, section]));
    return reportCompositionCaptions({
      bolumler: draft.kompozisyon.bolumler.map((section) => {
        const current = docSections.get(section.kimlik);
        const fixed = section.bloklar.filter((block) => block.icerik !== 'bilesen');
        const free = current ? layoutOf(current).map((entry) => previews.get(entry.kimlik)?.component).filter(Boolean) : [];
        return { bloklar: [...fixed.slice(0, 1), ...free, ...fixed.slice(1)] };
      })
    });
  }, [doc.bolumler, draft.kompozisyon, enabled, layoutOf, previews]);

  const sectionOf = useCallback((kimlik) => docRef.current.bolumler.find((section) => layoutOf(section).some((entry) => entry.kimlik === kimlik)) ?? null, [docRef, layoutOf]);

  const commit = useCallback((sectionId, entries, message) => {
    const section = docRef.current.bolumler.find((item) => item.kimlik === sectionId);
    if (!section) return;
    const fallback = effectiveLayout({ ...section, bilesenler: undefined }, bySection.get(sectionId));
    const isDefault = entries.length === fallback.length && entries.every((entry, index) => sameEntry(entry, fallback[index]));
    for (const entry of entries) given.current.ids.add(entry.kimlik);
    emitSection(sectionId, { bilesenler: isDefault ? undefined : entries.map((entry) => ({ kimlik: entry.kimlik, konum: entry.konum, kaynak: entry.kaynak, baslik: entry.baslik ?? null, cizim: entry.cizim ?? null })) });
    if (message) announce?.(message);
  }, [announce, bySection, docRef, emitSection]);

  const capacityProblem = useCallback((sectionId, type, ignore = null) => {
    const allowed = permissions.get(sectionId)?.get(type) ?? 0;
    const section = docRef.current.bolumler.find((item) => item.kimlik === sectionId);
    const used = section ? layoutOf(section).filter((entry) => entry.kimlik !== ignore && parseRichTextLayoutId(entry.kimlik)?.tur === type).length : 0;
    if (!allowed) return 'Bu bölümün sunum tercihinde bu bileşen türü yok.';
    if (used >= allowed) return `Bu bölümde en çok ${allowed} ${TYPE_LABEL(type).toLocaleLowerCase('tr-TR')} bulunabilir.`;
    if (section && layoutOf(section).length >= RICH_TEXT_LAYOUT_LIMITS.perSection) return 'Bölümde en çok 12 serbest bileşen bulunabilir.';
    return null;
  }, [docRef, layoutOf, permissions]);

  const describeRef = useRef(null);
  const describe = useCallback((kimlik) => describeRef.current(kimlik), []);
  describeRef.current = (kimlik) => {
    const preview = previews.get(kimlik);
    const type = parseRichTextLayoutId(kimlik)?.tur;
    const caption = captions.get(kimlik);
    return caption ? `${caption.etiket} ${caption.numara}` : TYPE_LABEL(type ?? preview?.component?.tur);
  };

  const move = useCallback((kimlik, delta) => {
    const section = sectionOf(kimlik);
    if (!section || readOnly) return false;
    const next = stepLayoutEntry(layoutOf(section), kimlik, delta, section.bloklar);
    if (!next) {
      announce?.(delta < 0 ? 'Bileşen bölümün başında; başka bölüme taşımak için Bileşen panelini kullanın.' : 'Bileşen bölümün sonunda; başka bölüme taşımak için Bileşen panelini kullanın.');
      return false;
    }
    const placed = next.find((entry) => entry.kimlik === kimlik);
    commit(section.kimlik, next, `${describe(kimlik)} taşındı: ${placed.konum === 0 ? 'bölüm başı' : `${placed.konum}. paragraftan sonra`}.`);
    return true;
  }, [announce, commit, describe, layoutOf, readOnly, sectionOf]);

  const moveToSection = useCallback((kimlik, targetId, konum = null) => {
    const source = sectionOf(kimlik);
    const target = docRef.current.bolumler.find((section) => section.kimlik === targetId);
    if (!source || !target || readOnly) return null;
    const entry = layoutOf(source).find((item) => item.kimlik === kimlik);
    const type = parseRichTextLayoutId(kimlik).tur;
    const problem = capacityProblem(targetId, type);
    if (problem) { announce?.(problem); return null; }
    // Bölümler arası taşıma yeni kimlik alır; kaynak (taslak bileşeni ya da ölçüler) aynı kalır.
    const id = entry.kaynak.tur === 'taslak' && entry.kaynak.bilesen.startsWith(`${targetId}:`) && parseRichTextLayoutId(entry.kaynak.bilesen).tur === type
      && !layoutOf(target).some((item) => item.kimlik === entry.kaynak.bilesen) ? entry.kaynak.bilesen : nextLayoutId(targetId, type, given.current.ids);
    given.current.ids.add(id);
    const at = konum ?? target.bloklar.length;
    commit(source.kimlik, layoutOf(source).filter((item) => item.kimlik !== kimlik));
    commit(targetId, placeLayoutEntry([...layoutOf(target), { ...entry, kimlik: id, konum: at }], id, at), `${TYPE_LABEL(type)} “${target.baslik ?? targetId}” bölümüne taşındı.`);
    setSelected(id);
    return id;
  }, [announce, capacityProblem, commit, docRef, layoutOf, readOnly, sectionOf]);

  const place = useCallback((kimlik, sectionId, konum) => {
    const source = sectionOf(kimlik);
    if (!source || readOnly) return;
    if (source.kimlik !== sectionId) { moveToSection(kimlik, sectionId, konum); return; }
    commit(sectionId, placeLayoutEntry(layoutOf(source), kimlik, konum), `${describe(kimlik)} ${konum === 0 ? 'bölüm başına' : `${konum}. paragraftan sonraya`} yerleştirildi.`);
  }, [commit, describe, layoutOf, moveToSection, readOnly, sectionOf]);

  const update = useCallback((kimlik, change, message) => {
    const section = sectionOf(kimlik);
    if (!section || readOnly) return;
    commit(section.kimlik, layoutOf(section).map((entry) => (entry.kimlik === kimlik ? { ...entry, ...change } : entry)), message);
  }, [commit, layoutOf, readOnly, sectionOf]);

  const remove = useCallback((kimlik) => {
    const section = sectionOf(kimlik);
    if (!section || readOnly) return;
    const label = describe(kimlik);
    commit(section.kimlik, layoutOf(section).filter((entry) => entry.kimlik !== kimlik), `${label} rapordan kaldırıldı. Geçmiş sekmesinden geri yükleyebilirsiniz.`);
    setSelected(null);
  }, [commit, describe, layoutOf, readOnly, sectionOf]);

  /** Dönüşüm seçenekleri: taslak bileşeninde sunucunun hesapladığı, ölçü bileşeninde aynı saf kurucuyla denetlenen. */
  const conversionOptions = useCallback((entry) => {
    if (entry.kaynak.tur === 'taslak') return conversions.get(entry.kaynak.bilesen) ?? componentConversionOptions(draftComponents.get(entry.kaynak.bilesen));
    if (entry.kaynak.tur !== 'olcu') return NO_LIST;
    const values = entry.kaynak.olculer.map((ref) => measures.get(ref)).filter(Boolean);
    return [['tablo', null], ['grafik', 'cubuk'], ['grafik', 'yatay_cubuk'], ['gosterge_karti', null]].map(([tur, cizim]) => {
      try {
        buildMeasureComponentData(tur, values, { cizim });
        return { tur, cizim, uygun: true, neden: null };
      } catch (error) {
        return { tur, cizim, uygun: false, neden: error.reason ?? 'Uygun değil.' };
      }
    });
  }, [conversions, draftComponents, measures]);

  const convert = useCallback((kimlik, tur, cizim) => {
    const section = sectionOf(kimlik);
    if (!section || readOnly) return null;
    const entry = layoutOf(section).find((item) => item.kimlik === kimlik);
    const current = parseRichTextLayoutId(kimlik).tur;
    if (current === tur) {
      update(kimlik, { cizim }, `${describe(kimlik)}: ${REPORT_LAYOUT_CHART_LABELS[cizim]} seçildi; değerler değişmedi.`);
      return kimlik;
    }
    const problem = capacityProblem(section.kimlik, tur, kimlik);
    if (problem) { announce?.(problem); return null; }
    // Tür dönüşümü yeni kimlik alır; özgün kimliğe dönüş, aynı türetimle verilmişse aynı kimliği kullanır.
    const back = entry.kaynak.tur === 'taslak' && parseRichTextLayoutId(entry.kaynak.bilesen).tur === tur && entry.kaynak.bilesen.startsWith(`${section.kimlik}:`)
      && !layoutOf(section).some((item) => item.kimlik === entry.kaynak.bilesen) ? entry.kaynak.bilesen : null;
    const id = back ?? nextLayoutId(section.kimlik, tur, given.current.ids);
    given.current.ids.add(id);
    commit(section.kimlik, layoutOf(section).map((item) => (item.kimlik === kimlik ? {
      ...item, kimlik: id, cizim: tur === 'grafik' ? cizim : null, baslik: tur === 'gosterge_karti' ? null : item.baslik
    } : item)), `${TYPE_LABEL(current)} ${TYPE_LABEL(tur).toLocaleLowerCase('tr-TR')} olarak gösteriliyor; değerler değişmedi.`);
    setSelected(id);
    return id;
  }, [announce, capacityProblem, commit, describe, layoutOf, readOnly, sectionOf, update]);

  const insert = useCallback((sectionId, spec, konum) => {
    const section = docRef.current.bolumler.find((item) => item.kimlik === sectionId);
    if (!section || readOnly) return null;
    const problem = capacityProblem(sectionId, spec.tur);
    if (problem) { announce?.(problem); return null; }
    const reuse = spec.kaynak.tur === 'taslak' && spec.kaynak.bilesen.startsWith(`${sectionId}:`) ? spec.kaynak.bilesen : null;
    const id = reuse ?? nextLayoutId(sectionId, spec.tur, given.current.ids);
    given.current.ids.add(id);
    const at = Math.min(konum ?? section.bloklar.length, section.bloklar.length);
    commit(sectionId, placeLayoutEntry([...layoutOf(section), { kimlik: id, konum: at, kaynak: spec.kaynak, baslik: spec.baslik ?? null, cizim: spec.cizim ?? null }], id, at),
      `${TYPE_LABEL(spec.tur)} eklendi.`);
    setSelected(id);
    return id;
  }, [announce, capacityProblem, commit, docRef, layoutOf, readOnly]);

  /** Rapordan kaldırılmış taslak bileşenleri (yeniden eklenebilir). */
  const removedDrafts = useMemo(() => {
    if (!enabled) return NO_LIST;
    const used = new Set(doc.bolumler.flatMap((section) => layoutOf(section).filter((entry) => entry.kaynak.tur === 'taslak').map((entry) => entry.kaynak.bilesen)));
    return (layoutData.taslakBilesenleri ?? []).filter((item) => !used.has(item.bilesen.kimlik));
  }, [doc.bolumler, enabled, layoutData, layoutOf]);

  useEffect(() => { if (selected && !previews.has(selected)) setSelected(null); }, [previews, selected]);

  const edit = useCallback((kimlik) => { setSelected(kimlik); onEdit?.(kimlik); }, [onEdit]);

  return {
    enabled, layoutOf, previews, captions, selected, setSelected, edit, move, moveToSection, place, update, remove, convert, insert,
    conversionOptions, capacityProblem, removedDrafts, measures: layoutData?.olcuKatalogu ?? NO_LIST, describe, readOnly
  };
}

/** Bölüm içindeki bileşen kartı: seçim, sürükleme tutamağı, yukarı/aşağı ve Alt+Ok ile taşıma. */
export function LayoutCard({ preview, editing, captions, partialRefs, period, scope, index, total }) {
  const { entry, component, error } = preview;
  const selected = editing.selected === entry.kimlik;
  const editable = !editing.readOnly;
  const label = editing.describe(entry.kimlik);
  const origin = entry.kaynak.tur === 'yonetici' ? 'Yönetici notu' : entry.kaynak.tur === 'olcu' ? 'Yönetici · yetkili ölçülerden'
    : entry.kaynak.bilesen !== entry.kimlik || entry.baslik || entry.cizim ? 'Bilgin önerisi · yönetici düzenledi' : 'Bilgin önerisi';
  const onKeyDown = (event) => {
    if (event.target !== event.currentTarget) return;
    if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown') && editable) {
      event.preventDefault();
      if (editing.move(entry.kimlik, event.key === 'ArrowUp' ? -1 : 1)) {
        requestAnimationFrame(() => document.querySelector(`[data-ers-yer="${CSS.escape(entry.kimlik)}"]`)?.focus({ preventScroll: false }));
      }
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      editing.edit(entry.kimlik);
    }
  };
  return <div className={`ers-lc${selected ? ' is-selected' : ''}${error ? ' is-error' : ''}`} data-ers-yer={entry.kimlik} tabIndex={0} role="group"
    aria-roledescription="rapor bileşeni" aria-label={`${label}, ${origin}. ${index + 1}/${total}.${editable ? ' Seçmek için Enter, taşımak için Alt ve yukarı ya da aşağı ok.' : ''}`}
    onKeyDown={onKeyDown} onClick={(event) => { if (!event.target.closest('button')) editing.setSelected(entry.kimlik); }}>
    {editable && <div className="ers-lc-bar">
      <button type="button" className="ers-lc-grip" draggable aria-label={`${label} bileşenini sürükle`} title="Sürükleyerek paragraflar arasına ya da başka bölüme taşıyın"
        onDragStart={(event) => {
          event.dataTransfer.setData(COMPONENT_DRAG_TYPE, entry.kimlik);
          event.dataTransfer.effectAllowed = 'move';
          event.currentTarget.closest('.ers-lc')?.classList.add('is-dragging');
          document.documentElement.classList.add('ers-dragging-component');
        }}
        onDragEnd={(event) => {
          event.currentTarget.closest('.ers-lc')?.classList.remove('is-dragging');
          document.documentElement.classList.remove('ers-dragging-component');
        }}><Icons.Grip size={14} aria-hidden="true" /></button>
      <span className="ers-lc-label">{label}<small>{origin}</small></span>
      <span className="ers-lc-actions">
        <button type="button" className="ers-lc-btn" onClick={() => editing.move(entry.kimlik, -1)} aria-label={`${label} bileşenini yukarı taşı`} title="Yukarı taşı (Alt+↑)"><Icons.ArrowUp size={13} aria-hidden="true" /></button>
        <button type="button" className="ers-lc-btn" onClick={() => editing.move(entry.kimlik, 1)} aria-label={`${label} bileşenini aşağı taşı`} title="Aşağı taşı (Alt+↓)"><Icons.ArrowDown size={13} aria-hidden="true" /></button>
        <button type="button" className="ers-lc-btn is-edit" onClick={() => editing.edit(entry.kimlik)} aria-pressed={selected} aria-label={`${label} bileşenini düzenle`}>Düzenle</button>
      </span>
    </div>}
    {component ? <ReportComponent component={component} captions={captions} partialRefs={partialRefs} period={period} scope={scope} />
      : <p className="ers-lc-error" role="alert"><Icons.Alert size={13} aria-hidden="true" /> {error}</p>}
  </div>;
}

/** Bölüm editörünün widget kökleri için portallar. */
export function LayoutPortals({ layout, hosts, editing, captions, partialRefs, period, scope }) {
  return layout.map((entry, index) => {
    const host = hosts.get(entry.kimlik);
    const preview = editing.previews.get(entry.kimlik);
    if (!host || !preview) return null;
    return createPortal(<LayoutCard preview={preview} editing={editing} captions={captions} partialRefs={partialRefs} period={period} scope={scope} index={index} total={layout.length} />, host, entry.kimlik);
  });
}

function ConversionButtons({ editing, entry }) {
  const current = parseRichTextLayoutId(entry.kimlik).tur;
  const options = editing.conversionOptions(entry);
  if (!REPORT_LAYOUT_DATA_TYPES.includes(current)) return <p className="ers-hint">Metin bileşenleri dönüştürülmez; taşınabilir ya da kaldırılabilir.</p>;
  const currentDrawing = editing.previews.get(entry.kimlik)?.component?.veri?.cizim ?? null;
  return <ul className="ers-cp-options" aria-label="Gösterim biçimi">
    {options.map((option) => {
      const active = option.tur === current && (option.tur !== 'grafik' || option.cizim === currentDrawing);
      const label = option.tur === 'grafik' ? REPORT_LAYOUT_CHART_LABELS[option.cizim] : TYPE_LABEL(option.tur);
      const capacity = option.tur !== current ? editing.capacityProblem(editing.previews.get(entry.kimlik).section, option.tur, entry.kimlik) : null;
      const reason = active ? null : (option.neden ?? capacity);
      return <li key={`${option.tur}:${option.cizim}`}>
        <button type="button" className={`ers-cp-option${active ? ' is-active' : ''}`} aria-pressed={active} disabled={active || Boolean(reason) || editing.readOnly}
          aria-describedby={reason ? `ers-cp-neden-${option.tur}-${option.cizim}` : undefined}
          onClick={() => editing.convert(entry.kimlik, option.tur, option.cizim)}>{label}</button>
        {reason && <small id={`ers-cp-neden-${option.tur}-${option.cizim}`}>{reason}</small>}
      </li>;
    })}
  </ul>;
}

function TitleField({ editing, entry, component }) {
  const original = component?.veri?.baslik ?? '';
  const [value, setValue] = useState(entry.baslik ?? original);
  useEffect(() => { setValue(entry.baslik ?? original); }, [entry.kimlik, entry.baslik, original]);
  const commitTitle = () => {
    const trimmed = value.trim();
    if (!trimmed || trimmed === original) { setValue(entry.baslik ?? original); return; }
    editing.update(entry.kimlik, { baslik: trimmed }, 'Başlık güncellendi.');
  };
  return <label className="ers-cp-field"><span>{parseRichTextLayoutId(entry.kimlik).tur === 'grafik' ? 'Şekil yazısı' : 'Tablo başlığı'}</span>
    <input type="text" value={value} maxLength={RICH_TEXT_LAYOUT_LIMITS.titleChars} disabled={editing.readOnly}
      onChange={(event) => setValue(event.target.value)} onBlur={commitTitle} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); commitTitle(); } }} />
    <small>{Array.from(value).length}/{RICH_TEXT_LAYOUT_LIMITS.titleChars} · Değerler ve kaynak notu değişmez.</small>
  </label>;
}

function CalloutFields({ editing, entry }) {
  const [text, setText] = useState(entry.kaynak.metin);
  useEffect(() => { setText(entry.kaynak.metin); }, [entry.kimlik, entry.kaynak.metin]);
  const save = (change) => editing.update(entry.kimlik, { kaynak: { ...entry.kaynak, ...change } }, 'Vurgu güncellendi.');
  return <>
    <label className="ers-cp-field"><span>Nitelik</span>
      <select value={entry.kaynak.nitelik} disabled={editing.readOnly} onChange={(event) => save({ nitelik: event.target.value })}>
        {HIGHLIGHT_KINDS.map((kind) => <option key={kind} value={kind}>{REPORT_HIGHLIGHT_LABELS[kind]}</option>)}
      </select>
    </label>
    <label className="ers-cp-field"><span>Metin</span>
      <textarea rows={4} value={text} maxLength={RICH_TEXT_LAYOUT_LIMITS.calloutChars} disabled={editing.readOnly} onChange={(event) => setText(event.target.value)}
        onBlur={() => { if (text.trim() && text.trim() !== entry.kaynak.metin) save({ metin: text.trim() }); else setText(entry.kaynak.metin); }} />
      <small>{Array.from(text).length}/{RICH_TEXT_LAYOUT_LIMITS.calloutChars} · Yönetici notu olarak yazılır; kanıt göstermez.</small>
    </label>
  </>;
}

function MeasurePicker({ editing, sectionId, konum, type, onDone }) {
  const [picked, setPicked] = useState([]);
  const [title, setTitle] = useState('');
  const values = picked.map((ref) => editing.measures.find((entry) => entry.kimlik === ref)).filter(Boolean);
  let problem = null;
  if (values.length) {
    try { buildMeasureComponentData(type, values, { baslik: title.trim() || null }); } catch (error) { problem = error.reason; }
  }
  const capacity = editing.capacityProblem(sectionId, type);
  return <div className="ers-cp-picker">
    <p className="ers-hint">Değerler sunucunun yetkili Rota kayıtlarından çözdüğü ölçülerdir; eksik değer seçilemez ve sıfır yazılmaz.</p>
    {type !== 'gosterge_karti' && <label className="ers-cp-field"><span>{type === 'grafik' ? 'Şekil yazısı' : 'Tablo başlığı'}</span>
      <input type="text" value={title} maxLength={RICH_TEXT_LAYOUT_LIMITS.titleChars} placeholder="Seçilen göstergeler" onChange={(event) => setTitle(event.target.value)} /></label>}
    <fieldset className="ers-cp-measures"><legend>Ölçüler ({picked.length}/{type === 'gosterge_karti' ? 6 : 12})</legend>
      {editing.measures.map((measure) => {
        const missing = measure.olcu.tur !== 'deger';
        return <label key={measure.kimlik} className={missing ? 'is-missing' : ''}>
          <input type="checkbox" disabled={missing} checked={picked.includes(measure.kimlik)}
            onChange={(event) => setPicked((list) => (event.target.checked ? [...list, measure.kimlik] : list.filter((ref) => ref !== measure.kimlik)))} />
          <span>{measure.etiket}</span><strong>{formatReportMeasure(measure.olcu)}</strong>
        </label>;
      })}
    </fieldset>
    {(problem || capacity) && <p className="ers-cp-reason" role="status">{capacity ?? problem}</p>}
    <div className="ers-cp-row">
      <button type="button" className="btn" onClick={onDone}>Vazgeç</button>
      <button type="button" className="btn primary" disabled={!values.length || Boolean(problem) || Boolean(capacity)}
        onClick={() => { editing.insert(sectionId, { tur: type, kaynak: { tur: 'olcu', olculer: picked }, baslik: title.trim() || null }, konum); onDone(); }}>Ekle</button>
    </div>
  </div>;
}

/** Ekleme menüsü: yönetici vurgusu, ölçülerden veri bileşeni ya da kaldırılmış taslak bileşeni. */
export function InsertMenu({ editing, sectionId, sectionTitle, konum, onPick, onClose }) {
  const ref = useRef(null);
  useEffect(() => {
    ref.current?.querySelector('button:not(:disabled)')?.focus();
    const close = (event) => { if (!ref.current?.contains(event.target)) onClose(); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [onClose]);
  const item = (key, label, hint, type, action) => {
    const problem = editing.capacityProblem(sectionId, type);
    return <li key={key}><button type="button" role="menuitem" disabled={Boolean(problem)} onClick={action} title={problem ?? hint}>
      <strong>{label}</strong><small>{problem ?? hint}</small></button></li>;
  };
  return <div className="ers-insert-menu" ref={ref} role="menu" aria-label={`${sectionTitle} bölümüne bileşen ekle`}
    onKeyDown={(event) => {
      if (event.key === 'Escape') { event.preventDefault(); onClose(true); }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const buttons = [...ref.current.querySelectorAll('button:not(:disabled)')];
        const index = buttons.indexOf(document.activeElement);
        buttons[(index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
      }
    }}>
    <p className="ers-insert-where">{sectionTitle} · {konum === 0 ? 'bölüm başına' : `${konum}. paragraftan sonra`}</p>
    <ul>
      {item('vurgu', 'Yönetici vurgusu', 'Karar, risk ya da bilgi notu', 'vurgu_kutusu', () => onPick({ tur: 'vurgu_kutusu' }))}
      {item('kart', 'Gösterge kartı', 'Yetkili ölçülerden en çok 6 kart', 'gosterge_karti', () => onPick({ tur: 'gosterge_karti', olcu: true }))}
      {item('tablo', 'Tablo', 'Yetkili ölçülerden gösterge tablosu', 'tablo', () => onPick({ tur: 'tablo', olcu: true }))}
      {item('grafik', 'Grafik', 'Aynı birimli ölçülerden çubuk grafik', 'grafik', () => onPick({ tur: 'grafik', olcu: true }))}
      {editing.removedDrafts.map(({ bilesen, bolum }) => item(`taslak-${bilesen.kimlik}`, `Geri ekle: ${TYPE_LABEL(bilesen.tur)}`,
        `${bilesen.veri?.baslik ?? bilesen.veri?.metin?.slice(0, 48) ?? 'Bilgin önerisi'}${bolum !== sectionId ? ' · başka bölümden' : ''}`, bilesen.tur,
        () => onPick({ tur: bilesen.tur, kaynak: { tur: 'taslak', bilesen: bilesen.kimlik } })))}
    </ul>
  </div>;
}

/** Bağlamsal panelin Bileşen sekmesi: seçili bileşenin ayrıntısı ve eylemleri, ya da ekleme adımı. */
export function ComponentPanel({ editing, sections, adding, onAddingDone, evidenceById }) {
  if (adding) {
    const sectionTitle = sections.find((section) => section.kimlik === adding.sectionId)?.baslik ?? adding.sectionId;
    if (adding.tur === 'vurgu_kutusu') return <NewCallout editing={editing} adding={adding} sectionTitle={sectionTitle} onDone={onAddingDone} />;
    return <div className="ers-cp">
      <h3 className="ers-cp-title">{TYPE_LABEL(adding.tur)} ekle <small>{sectionTitle}</small></h3>
      <MeasurePicker editing={editing} sectionId={adding.sectionId} konum={adding.konum} type={adding.tur} onDone={onAddingDone} />
    </div>;
  }
  const preview = editing.selected ? editing.previews.get(editing.selected) : null;
  if (!preview) {
    return <div className="ers-cp is-empty">
      <Icons.Layers size={20} aria-hidden="true" />
      <p><strong>Bileşen seçilmedi.</strong></p>
      <p className="ers-hint">Belgedeki bir tablo, grafik, kart ya da vurguyu seçin. Tutamaktan sürükleyerek paragraflar arasına bırakabilir, Alt+↑/↓ ile taşıyabilirsiniz. Yeni bileşen için araç çubuğundaki “Bileşen ekle”yi kullanın.</p>
    </div>;
  }
  const { entry, component, section } = preview;
  const type = parseRichTextLayoutId(entry.kimlik).tur;
  const otherSections = sections.filter((item) => item.kimlik !== section);
  const refs = component?.kaynaklar ?? [];
  return <div className="ers-cp">
    <h3 className="ers-cp-title">{editing.describe(entry.kimlik)} <small>{TYPE_LABEL(type)} · {sections.find((item) => item.kimlik === section)?.baslik}</small></h3>
    <dl className="ers-cp-facts">
      <div><dt>Kaynak</dt><dd>{entry.kaynak.tur === 'yonetici' ? 'Yönetici notu (kanıt göstermez)' : entry.kaynak.tur === 'olcu' ? `${entry.kaynak.olculer.length} yetkili ölçü` : 'Bilgin önerisi, sunucu doğruladı'}</dd></div>
      <div><dt>Kimlik</dt><dd><code>{entry.kimlik}</code></dd></div>
      <div><dt>Kanıt</dt><dd>{refs.length ? reportSourceLabel(refs) : '—'}</dd></div>
    </dl>
    {['tablo', 'grafik'].includes(type) && component && <TitleField editing={editing} entry={entry} component={component} />}
    {entry.kaynak.tur === 'yonetici' && <CalloutFields editing={editing} entry={entry} />}
    <section className="ers-cp-group" aria-label="Gösterim biçimi"><h4>Gösterim</h4><ConversionButtons editing={editing} entry={entry} /></section>
    <section className="ers-cp-group" aria-label="Konum"><h4>Konum</h4>
      <div className="ers-cp-row">
        <button type="button" className="btn" disabled={editing.readOnly} onClick={() => editing.move(entry.kimlik, -1)}><Icons.ArrowUp size={13} aria-hidden="true" /> Yukarı</button>
        <button type="button" className="btn" disabled={editing.readOnly} onClick={() => editing.move(entry.kimlik, 1)}><Icons.ArrowDown size={13} aria-hidden="true" /> Aşağı</button>
      </div>
      {otherSections.length > 0 && <label className="ers-cp-field"><span>Başka bölüme taşı</span>
        <select value="" disabled={editing.readOnly} onChange={(event) => { if (event.target.value) editing.moveToSection(entry.kimlik, event.target.value); }}>
          <option value="">Bölüm seçin…</option>
          {otherSections.map((item) => {
            const problem = editing.capacityProblem(item.kimlik, type);
            return <option key={item.kimlik} value={item.kimlik} disabled={Boolean(problem)}>{item.baslik}{problem ? ' — uygun değil' : ''}</option>;
          })}
        </select>
        <small>Başka bölüme taşınan bileşen yeni kimlik alır; değerleri değişmez.</small>
      </label>}
    </section>
    {refs.length > 0 && <details className="ers-cp-evidence"><summary>Dayanak kayıtları ({refs.length})</summary>
      <ul>{refs.slice(0, 12).map((ref) => <li key={ref}><code>{ref}</code> {evidenceById.get(ref)?.etiket ?? ''}</li>)}</ul></details>}
    <div className="ers-cp-danger">
      <button type="button" className="btn danger" disabled={editing.readOnly} onClick={() => editing.remove(entry.kimlik)}><Icons.Trash size={13} aria-hidden="true" /> Rapordan kaldır</button>
      <small>Kaldırılan taslak bileşeni “Bileşen ekle” menüsünden geri eklenebilir; kimliği başka bileşene verilmez.</small>
    </div>
  </div>;
}

function NewCallout({ editing, adding, sectionTitle, onDone }) {
  const [kind, setKind] = useState('karar_ihtiyaci');
  const [text, setText] = useState('');
  const capacity = editing.capacityProblem(adding.sectionId, 'vurgu_kutusu');
  return <div className="ers-cp">
    <h3 className="ers-cp-title">Yönetici vurgusu ekle <small>{sectionTitle}</small></h3>
    <label className="ers-cp-field"><span>Nitelik</span>
      <select value={kind} onChange={(event) => setKind(event.target.value)}>{HIGHLIGHT_KINDS.map((item) => <option key={item} value={item}>{REPORT_HIGHLIGHT_LABELS[item]}</option>)}</select></label>
    <label className="ers-cp-field"><span>Metin</span>
      <textarea rows={4} value={text} maxLength={RICH_TEXT_LAYOUT_LIMITS.calloutChars} onChange={(event) => setText(event.target.value)} autoFocus />
      <small>{Array.from(text).length}/{RICH_TEXT_LAYOUT_LIMITS.calloutChars} · Word belgesinde “Yönetici notu” olarak yazılır.</small></label>
    {capacity && <p className="ers-cp-reason" role="status">{capacity}</p>}
    <div className="ers-cp-row">
      <button type="button" className="btn" onClick={onDone}>Vazgeç</button>
      <button type="button" className="btn primary" disabled={!text.trim() || Boolean(capacity)}
        onClick={() => { editing.insert(adding.sectionId, { tur: 'vurgu_kutusu', kaynak: { tur: 'yonetici', nitelik: kind, metin: text.trim() } }, adding.konum); onDone(); }}>Ekle</button>
    </div>
  </div>;
}

export { layoutDerivationKey };
