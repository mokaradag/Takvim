'use client';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icons } from '../../../../components/icons';
import {
  buildMeasureComponentData,
  clearedLayoutEntries,
  componentConversionOptions,
  defaultLayoutEntries,
  effectiveLayout,
  insertLayoutEntry,
  layoutDerivationKey,
  materializeLayoutEntry,
  MEASURE_CATALOG_LIMIT,
  REPORT_LAYOUT_DEFAULT_TITLE,
  nextLayoutId,
  REPORT_LAYOUT_CHART_LABELS,
  REPORT_LAYOUT_CONVERSION_TARGETS,
  REPORT_LAYOUT_DATA_TYPES,
  ReportLayoutError,
  stepLayoutEntry
} from '../../../../domain/ai/report/reportCompositionEditing.js';
import {
  formatReportMeasure, reportShareParts,
  REPORT_CHART_SIZE_LABELS,
  REPORT_COMPONENT_TYPE_LABELS,
  REPORT_COMPONENT_LIMITS,
  ReportComponentError,
  validateReportComponent,
  REPORT_HIGHLIGHT_LABELS,
  reportChartEvidenceLabels, reportChartLayout,
  reportCompositionCaptions,
  reportSourceLabel
} from '../../../../domain/ai/report/reportComponentComposition.js';
import { layoutHeadingsValid, richTextNarrativeKey, parseRichTextLayoutId, RICH_TEXT_LAYOUT_LIMITS, RichTextError, validateRichTextDocument, validComponentText } from '../../../../domain/ai/report/reportRichText.js';
import { COMPONENT_DRAG_TYPE, livePlacement, pendingNoteCount } from './richTextEditor.js';
import { MeasureLookup, ReportComponent } from './StudioComponents.jsx';
import { COMPONENT_ICONS } from './studioIcons.js';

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
const INVALID_PLACEMENT = 'Bu konumda alt başlıklar bitişik veya içeriksiz kalır. Başka bir konum seçin.';
export const insertionKey = (section) => richTextNarrativeKey({ ...section, one_cikan_tespit: null });

function payloadRefs(type, data) {
  const refs = [];
  const add = (list) => { for (const ref of list ?? []) if (!refs.includes(ref)) refs.push(ref); };
  const cell = (value) => { if (value?.tur === 'deger') add(value.kanitlar); };
  if (type === 'tablo') for (const row of data.satirlar) { row.hucreler.forEach(cell); add(row.kanitlar); }
  else if (type === 'grafik') for (const series of data.seriler) series.noktalar.forEach((point) => cell(point.olcu));
  else if (type === 'gosterge_karti') data.kartlar.forEach((card) => { cell(card.olcu); cell(card.onceki); });
  else if (type === 'madde_listesi' || type === 'numarali_liste') data.ogeler.forEach((item) => add(item.kanitlar));
  else if (type === 'vurgu_kutusu') add(data.kanitlar);
  return refs;
}

function sameEntry(left, right) {
  return left.kimlik === right.kimlik && left.konum === right.konum && JSON.stringify(left.kaynak) === JSON.stringify(right.kaynak)
    && (left.baslik ?? null) === (right.baslik ?? null) && (left.cizim ?? null) === (right.cizim ?? null) && (left.boyut ?? null) === (right.boyut ?? null);
}

// En eski revizyon düştüğünde ona bağlı alternatifler de değişebilir. Yalnız saklanan
// başlangıçların haklarını ilerlet, geçmiş belge metinlerini veya atlanan geçişleri kullanma.
function savedLayoutState(prior, draft, components) {
  const windows = new Map();
  const restore = draft.duzen?.geriEkleme;
  if (prior.id === draft.kimlik && draft.surum === prior.version + 1) {
    for (const { surum } of draft.revizyonlar ?? []) {
      if (surum !== prior.version && !prior.windows.has(surum)) continue;
      windows.set(surum, clearedLayoutEntries(prior.windows.get(surum) ?? [], prior.document, draft.belge, prior.version, components));
    }
  } else if (restore && restore.surum === draft.surum) {
    // Atlanan geçişi tahmin etme. Yetkili okumada bildirilen özgün grafikler, yalnız
    // boşaltmanın başlangıcını hâlâ içeren revizyon pencerelerinde kullanılabilir.
    for (const { surum } of draft.revizyonlar ?? []) {
      const records = restore.grafikler.filter((item) => item.surum >= surum)
        .map(({ kimlik, bilesen, surum: version }) => ({ item: { kimlik, kaynak: { tur: 'taslak', bilesen } }, version }));
      windows.set(surum, records);
    }
  }
  return { id: draft.kimlik, version: draft.surum, origins: new Map(), document: draft.belge, windows, previous: windows.values().next().value };
}

/** Düzen işlemleri ve önizleme durumu. `enabled` yalnızca bileşenli taslakta doğrudur. */
export function useCompositionEditing({ getView = () => null, draft, doc, docRef, emitDocument, readOnly, announce, onNotice = announce, onEdit = null, onMove, onPlacement, onRemove, onDragEnd }) {
  const layoutData = draft.duzen ?? null;
  const enabled = Boolean(layoutData) && Boolean(draft.kompozisyon);
  const draftComponents = useMemo(() => new Map((layoutData?.taslakBilesenleri ?? []).map((item) => [item.bilesen.kimlik, item.bilesen])), [layoutData]);
  const conversionLabels = useMemo(() => new Map((layoutData?.taslakBilesenleri ?? []).map((item) => [
    item.bilesen.kimlik, item.donusumSerileri ? { kategoriler: item.donusumEtiketleri, seriler: item.donusumSerileri } : item.donusumEtiketleri
  ])), [layoutData]);
  const conversions = useMemo(() => new Map((layoutData?.taslakBilesenleri ?? []).map((item) => [item.bilesen.kimlik, item.seriliDonusumler ?? item.donusumler])), [layoutData]);
  const bySection = useMemo(() => {
    const out = new Map();
    for (const item of layoutData?.taslakBilesenleri ?? []) out.set(item.bolum, [...(out.get(item.bolum) ?? []), item.bilesen]);
    return out;
  }, [layoutData]);
  const measures = useMemo(() => new Map((layoutData?.olcuKatalogu ?? []).map((entry) => [entry.kimlik, entry])), [layoutData]);
  const permissions = useMemo(() => new Map((layoutData?.izinler ?? []).map((entry) => [entry.bolum, new Map(entry.izinli.map((choice) => [choice.tur, choice.en_cok]))])), [layoutData]);
  // Geri alma sırasında önceki otomatik kaydın yerleşimleri sunucuyla aynı kurala tabidir.
  const saved = useRef({});
  if (saved.current.id !== draft.kimlik || saved.current.version !== draft.surum) {
    saved.current = savedLayoutState(saved.current, draft, [...draftComponents.values()]);
  }
  const given = useRef(null);
  if (given.current?.draft !== draft.kimlik) given.current = { draft: draft.kimlik, ids: new Set() };
  for (const id of layoutData?.kimlikler ?? []) given.current.ids.add(id);
  for (const section of doc.bolumler) for (const entry of section.bilesenler ?? []) given.current.ids.add(entry.kimlik);
  const chunkSources = useMemo(() => new Map((draft.kanitlar ?? []).filter((item) => item.tur === 'kaynak')
    .map((item) => [item.kimlik, item.kaynak])), [draft.kanitlar]);
  const [selected, setSelected] = useState(null);

  const required = useMemo(() => new Set(draft.bolumler?.filter((item) => item.zorunlu).map((item) => item.kimlik)), [draft.bolumler]);
  const layoutOf = useCallback((section) => {
    if (!enabled) return NO_LIST;
    const originals = bySection.get(section.kimlik);
    if (required.has(section.kimlik) && !section.bloklar.length) return section.bilesenler ?? defaultLayoutEntries(originals, 0);
    return effectiveLayout(section, originals);
  }, [bySection, enabled, required]);

  // Zorunlu bölüm yeniden yazılırken bir karakterlik gövdeye yer ayır.
  // Yalnızca doğrulama kopyasında kullanılır. Not, kimlik ve kaynak denetimleri aynen çalışır.
  const validateLocal = useCallback((candidate) => {
    const bolumler = candidate.bolumler.map((section) => required.has(section.kimlik) && !section.bloklar.length
      ? { ...section, bloklar: [{ tur: 'paragraf', parcalar: [{ metin: '…' }] }] } : section);
    const checked = validateRichTextDocument({ ...candidate, bolumler }, { sectionIds: bolumler.map(({ kimlik }) => kimlik), originals: bySection });
    return { ...checked, bolumler: checked.bolumler.map((section, i) => bolumler[i] === candidate.bolumler[i] ? section : candidate.bolumler[i]) };
  }, [bySection, required]);

  // Önizlemeyi güncel düzen girdisinden türet. Önceki kaydın başlık ve çizim seçimlerini geri taşıma.
  const previews = useMemo(() => {
    const out = new Map();
    if (!enabled) return out;
    for (const section of doc.bolumler) {
      for (const entry of layoutOf(section)) {
        try {
          const candidate = materializeLayoutEntry(entry, { draftComponents, measures, conversionLabels, clearedEntries: saved.current.previous, savedDocument: draft.belge, document: doc });
          out.set(entry.kimlik, { entry, section: section.kimlik, component: { ...candidate, kaynaklar: payloadRefs(candidate.tur, candidate.veri) } });
        } catch (error) {
          if (!(error instanceof ReportLayoutError)) throw error;
          out.set(entry.kimlik, { entry, section: section.kimlik, component: null, error: error.reason });
        }
      }
    }
    return out;
  }, [doc, draftComponents, enabled, layoutOf, measures, conversionLabels, draft.belge]);

  // Tablo ve şekil numaraları önizleme sırasından (Word ile aynı kural: bölüm sırası, serbest bileşenler, sabit bloklar).
  const captionsFor = useCallback((sections) => {
    if (!enabled) return reportCompositionCaptions(draft.kompozisyon);
    const currentById = new Map(sections.map((section) => [section.kimlik, section]));
    const saved = new Map(draft.kompozisyon.bolumler.map((section) => [section.kimlik, section]));
    const order = [...sections.map((section) => section.kimlik), ...[...saved.keys()].filter((id) => !currentById.has(id))];
    return reportCompositionCaptions({
      bolumler: order.map((id) => {
        const current = currentById.get(id);
        const section = saved.get(id) ?? { bloklar: [] };
        const fixed = section.bloklar.filter((block) => block.icerik !== 'bilesen');
        const free = current ? layoutOf(current).map((entry) => previews.get(entry.kimlik)?.component).filter(Boolean) : [];
        return { kimlik: id, bloklar: [...fixed.slice(0, 1), ...free, ...fixed.slice(1)] };
      })
    });
  }, [draft.kompozisyon, enabled, layoutOf, previews]);
  const captions = useMemo(() => captionsFor(doc.bolumler), [captionsFor, doc.bolumler]);

  const sectionOf = useCallback((kimlik) => docRef.current.bolumler.find((section) => layoutOf(section).some((entry) => entry.kimlik === kimlik)) ?? null, [docRef, layoutOf]);

  // Kaynak ve hedef aynı aday belgede doğrulanır. Kimlik ve başarı duyurusu ancak kabulden sonra yayımlanır.
  const commit = useCallback((sectionId, entries, message, source = null) => {
    if (readOnly) return false;
    const current = docRef.current;
    const candidate = { ...current, bolumler: current.bolumler.map((section) => {
      const list = section.kimlik === sectionId ? entries : section.kimlik === source?.kimlik ? source.bilesenler : null;
      if (!list) return section;
      const fallback = defaultLayoutEntries(bySection.get(section.kimlik), section.bloklar.length);
      const isDefault = (section.bloklar.length > 0 || !fallback.length) && list.length === fallback.length && list.every((entry, index) => sameEntry(entry, fallback[index]));
      return { ...section, bilesenler: isDefault ? undefined : list };
    }) };
    try {
      const checked = validateLocal(candidate);
      candidate.bolumler = candidate.bolumler.map((section, i) => section === current.bolumler[i] ? section
        : { ...section, bilesenler: checked.bolumler[i].bilesenler });
      const meta = draft.yapi?.bolumler.find((section) => section.kimlik === sectionId);
      const bolum = { kimlik: sectionId, rol: meta?.rol, kaynak_izni: meta?.kaynaklar };
      for (const entry of entries) {
        const component = materializeLayoutEntry(entry, { draftComponents, measures, conversionLabels, clearedEntries: saved.current.previous, savedDocument: draft.belge, document: candidate });
        validateReportComponent(component, { bolum, koken: component.sahip, chunkSources, deriveRefs: true, generated: true });
      }
    } catch (error) {
      if (error instanceof RichTextError) onNotice?.(error.code === 'RICH_TEXT_LIMIT' ? 'Raporun metin veya bileşen sınırı aşılıyor.' : 'Bölümde anlatı bulunmalı ve alt başlıktan sonra içerik gelmeli.');
      else if (error instanceof ReportComponentError) onNotice?.('Bileşen veya dayanakları bu bölüme uygun değil.');
      else if (error instanceof ReportLayoutError) onNotice?.(error.reason);
      else throw error;
      return false;
    }
    for (const entry of entries) given.current.ids.add(entry.kimlik);
    emitDocument(candidate);
    if (message) announce?.(typeof message === 'function' ? message(captionsFor(candidate.bolumler)) : message);
    return true;
  }, [announce, captionsFor, onNotice, bySection, chunkSources, docRef, draft.yapi, draftComponents, emitDocument, measures, readOnly, validateLocal, conversionLabels, draft.belge]);

  const allocate = useCallback((sectionId, type) => {
    try {
      return nextLayoutId(sectionId, type, given.current.ids, type === 'vurgu_kutusu' ? pendingNoteCount(getView(sectionId)) : 0);
    } catch (error) {
      if (!(error instanceof ReportLayoutError)) throw error;
      onNotice?.(error.reason);
      return null;
    }
  }, [getView, onNotice]);

  // İsteğe bağlı bölümün boş hali kayda geçmiş olabilir. Emekli bir notun
  // kimliğini canlandırmadan metnini ve konumunu geri getir.
  const availableEntries = (sectionId, placements, blocks) => {
    const used = new Set(docRef.current.bolumler.filter((section) => section.kimlik !== sectionId)
      .flatMap((section) => layoutOf(section).map((entry) => entry.kaynak.bilesen)));
    const available = placements.filter((item) => item.kaynak && (item.kaynak.tur !== 'taslak' || !used.has(item.kaynak.bilesen)));
    if (!blocks || available.length === placements.length || layoutHeadingsValid(available, blocks)) return available;
    // Taşınan gövdenin açıkta bıraktığı taslak başlığı yeniden ekleme menüsünde kalır.
    const heading = (item) => parseRichTextLayoutId(item.kimlik)?.tur === 'alt_baslik';
    const kept = new Set(available.filter((item) => !heading(item)));
    for (const item of [...available].reverse()) {
      if (!heading(item)) continue;
      kept.add(item);
      if (!layoutHeadingsValid(available.filter((entry) => kept.has(entry)), blocks)) kept.delete(item);
    }
    return available.filter((item) => kept.has(item));
  };
  const restoreEntries = (sectionId, placements, renamed = new Map(), blocks) => {
    const ids = new Set(given.current.ids);
    const pending = blocks ? 0 : pendingNoteCount(getView(sectionId));
    return availableEntries(sectionId, placements, blocks).map((item) => {
      if (item.kaynak.tur !== 'yonetici') return item;
      const kimlik = nextLayoutId(sectionId, 'vurgu_kutusu', ids, pending);
      ids.add(kimlik);
      renamed.set(kimlik, item.kimlik);
      return { ...item, kimlik };
    });
  };

  const capacityProblem = useCallback((sectionId, type, ignore = null) => {
    const allowed = permissions.get(sectionId)?.get(type) ?? 0;
    const section = docRef.current.bolumler.find((item) => item.kimlik === sectionId);
    const used = section ? layoutOf(section).filter((entry) => entry.kimlik !== ignore && parseRichTextLayoutId(entry.kimlik)?.tur === type).length : 0;
    if (!section?.bloklar.length) return 'Önce bölüm anlatısını yazın.';
    if (!allowed) return 'Bu bölümün sunum tercihinde bu bileşen türü yok.';
    if (used >= allowed) return `Bu bölümde en çok ${allowed} ${TYPE_LABEL(type).toLocaleLowerCase('tr-TR')} bulunabilir.`;
    if (layoutOf(section).filter((entry) => entry.kimlik !== ignore).length >= RICH_TEXT_LAYOUT_LIMITS.perSection) return 'Bölümde en çok 12 serbest bileşen bulunabilir.';
    return null;
  }, [docRef, layoutOf, permissions]);

  const describeRef = useRef(null);
  const describe = useCallback((kimlik, numbers) => describeRef.current(kimlik, numbers), []);
  describeRef.current = (kimlik, numbers = captions) => {
    const preview = previews.get(kimlik);
    const type = parseRichTextLayoutId(kimlik)?.tur;
    const caption = numbers.get(kimlik);
    return caption ? `${caption.etiket} ${caption.numara}` : TYPE_LABEL(type ?? preview?.component?.tur);
  };

  const move = useCallback((kimlik, delta) => {
    const section = sectionOf(kimlik);
    if (!section || readOnly) return false;
    const next = stepLayoutEntry(layoutOf(section), kimlik, delta, section.bloklar);
    if (!next) {
      const layout = layoutOf(section);
      const edge = delta < 0 ? layout[0] : layout.at(-1);
      if (edge?.kimlik !== kimlik || edge.konum !== (delta < 0 ? 0 : section.bloklar.length)) {
        onNotice?.('Bu yönde alt başlıkların arasındaki içeriği koruyan geçerli bir konum yok.');
        return false;
      }
      onNotice?.(delta < 0 ? 'Bileşen bölümün başında; başka bölüme taşımak için Bileşen panelini kullanın.' : 'Bileşen bölümün sonunda; başka bölüme taşımak için Bileşen panelini kullanın.');
      return false;
    }
    const placed = next.find((entry) => entry.kimlik === kimlik);
    const accepted = commit(section.kimlik, next, (numbers) => `${describe(kimlik, numbers)} taşındı: ${placed.konum === 0 ? 'bölüm başı' : `${placed.konum}. paragraftan sonra`}.`);
    if (accepted) onPlacement?.(section.kimlik, next, { moved: kimlik });
    return accepted;
  }, [onNotice, commit, describe, layoutOf, readOnly, sectionOf, onPlacement]);

  // Aynı düzenleme içinde geri dönen grafiğin özgün kimliğini koru.
  const chartOrigins = saved.current.origins;
  const moveToSection = useCallback((kimlik, targetId, konum = null, cursor = null) => {
    const source = sectionOf(kimlik);
    const target = docRef.current.bolumler.find((section) => section.kimlik === targetId);
    if (!source || !target || source === target || readOnly) return null;
    const entry = layoutOf(source).find((item) => item.kimlik === kimlik);
    const type = parseRichTextLayoutId(kimlik).tur;
    const problem = capacityProblem(targetId, type);
    if (problem) { onNotice?.(problem); return null; }
    // Bölümler arası taşıma yeni kimlik alır; kaynak (taslak bileşeni ya da ölçüler) aynı kalır.
    const origin = chartOrigins.get(kimlik);
    const returning = origin && parseRichTextLayoutId(origin).bolum === targetId
      && !layoutOf(target).some((item) => item.kimlik === origin);
    const id = returning ? origin : allocate(targetId, type);
    if (!id) return null;
    const moved = insertLayoutEntry(layoutOf(target), { ...entry, kimlik: id }, target.bloklar, konum, cursor);
    if (!moved) { onNotice?.(INVALID_PLACEMENT); return null; }
    const title = draft.bolumler?.find((item) => item.kimlik === targetId)?.baslik ?? 'Hedef';
    const remaining = layoutOf(source).filter((item) => item.kimlik !== kimlik);
    if (!commit(targetId, moved, `${TYPE_LABEL(type)} “${title}” bölümüne taşındı.`,
      { kimlik: source.kimlik, bilesenler: remaining })) return null;
    if (type === 'grafik' && !returning) chartOrigins.set(id, origin ?? kimlik);
    setSelected(id);
    onPlacement?.(targetId, moved, { insert: id, cursor });
    onMove?.(targetId);
    return id;
  }, [chartOrigins, allocate, onNotice, capacityProblem, commit, docRef, layoutOf, readOnly, sectionOf, draft.bolumler, onMove, onPlacement]);

  const place = useCallback((kimlik, sectionId, konum, cursor) => {
    const source = sectionOf(kimlik);
    if (!source || readOnly) return;
    if (source.kimlik !== sectionId) { moveToSection(kimlik, sectionId, konum, cursor); return; }
    const layout = layoutOf(source);
    const next = insertLayoutEntry(layout.filter((item) => item.kimlik !== kimlik), layout.find((item) => item.kimlik === kimlik), source.bloklar, konum, cursor);
    if (!next) { onNotice?.(INVALID_PLACEMENT); return; }
    if (commit(sectionId, next, (numbers) => `${describe(kimlik, numbers)} ${konum === 0 ? 'bölüm başına' : `${konum}. paragraftan sonraya`} yerleştirildi.`)) {
      onPlacement?.(sectionId, next, { moved: kimlik, cursor });
    }
  }, [commit, describe, layoutOf, moveToSection, readOnly, sectionOf, onPlacement, onNotice]);

  const update = useCallback((kimlik, change, message) => {
    const section = sectionOf(kimlik);
    if (!section || readOnly) return false;
    return commit(section.kimlik, layoutOf(section).map((entry) => (entry.kimlik === kimlik ? { ...entry, ...change } : entry)), message);
  }, [commit, layoutOf, readOnly, sectionOf]);

  const remove = useCallback((kimlik) => {
    const section = sectionOf(kimlik);
    if (!section || readOnly) return;
    const entry = layoutOf(section).find((item) => item.kimlik === kimlik);
    const saved = draft.belge?.bolumler.find((item) => item.kimlik === section.kimlik)?.bilesenler?.find((item) => item.kimlik === kimlik);
    if (entry.kaynak.tur === 'yonetici' && saved?.kaynak.metin !== entry.kaynak.metin
      && !window.confirm('Notun son hali kaydedilmedi. Kaldırırsanız bu metni geri getiremezsiniz. Devam edilsin mi?')) return;
    const label = describe(kimlik);
    if (!commit(section.kimlik, layoutOf(section).filter((entry) => entry.kimlik !== kimlik), `${label} rapordan kaldırıldı.`)) return;
    onRemove?.();
    setSelected(null);
  }, [commit, describe, draft.belge, layoutOf, readOnly, sectionOf, onRemove]);

  /** Dönüşüm seçenekleri: taslak bileşeninde sunucunun hesapladığı, ölçü bileşeninde aynı saf kurucuyla denetlenen. */
  const conversionOptions = useCallback((entry) => {
    if (entry.kaynak.tur === 'taslak') return conversions.get(entry.kaynak.bilesen) ?? componentConversionOptions(draftComponents.get(entry.kaynak.bilesen));
    if (entry.kaynak.tur !== 'olcu') return NO_LIST;
    const values = entry.kaynak.olculer.map((ref) => measures.get(ref)).filter(Boolean);
    return REPORT_LAYOUT_CONVERSION_TARGETS.map(([tur, cizim]) => {
      try {
        buildMeasureComponentData(tur, values, { cizim, measures });
        return { tur, cizim, uygun: true, neden: null };
      } catch (error) {
        if (!(error instanceof ReportLayoutError)) throw error;
        return { tur, cizim, uygun: false, neden: error.reason };
      }
    });
  }, [conversions, draftComponents, measures]);

  const convert = useCallback((kimlik, tur, cizim) => {
    const section = sectionOf(kimlik);
    if (!section || readOnly) return null;
    const entry = layoutOf(section).find((item) => item.kimlik === kimlik);
    const current = parseRichTextLayoutId(kimlik).tur;
    const original = draftComponents.get(entry.kaynak.bilesen)?.veri;
    if (tur === 'grafik' && cizim === (original?.cizim ?? 'yatay_cubuk')) cizim = null;
    if (tur === 'gosterge_karti' && entry.baslik) {
      onNotice?.('Kartta özel başlık korunamaz. Önce başlığı sıfırlayın.');
      return null;
    }
    if (current === tur) {
      return update(kimlik, { cizim }, `${describe(kimlik)}: ${REPORT_LAYOUT_CHART_LABELS[cizim ?? original?.cizim ?? 'yatay_cubuk']} seçildi; değerler değişmedi.`) ? kimlik : null;
    }
    const problem = capacityProblem(section.kimlik, tur, kimlik);
    if (problem) { onNotice?.(problem); return null; }
    const id = allocate(section.kimlik, tur);
    if (!id) return null;
    // Boyut tercihi yalnızca grafikte anlamlıdır; tablo ya da karta dönüşürken düşer.
    const layout = layoutOf(section).map(({ boyut, ...item }) => (item.kimlik === kimlik ? {
      ...item, kimlik: id, cizim: tur === 'grafik' ? cizim : null, baslik: tur === 'gosterge_karti' ? null : item.baslik
    } : { ...item, ...(boyut ? { boyut } : {}) }));
    if (!commit(section.kimlik, layout, `${TYPE_LABEL(current)} ${TYPE_LABEL(tur).toLocaleLowerCase('tr-TR')} olarak gösteriliyor; değerler değişmedi.`)) return null;
    onPlacement?.(section.kimlik, layout, { from: kimlik, to: id });
    setSelected(id);
    return id;
  }, [allocate, onNotice, capacityProblem, commit, describe, layoutOf, readOnly, sectionOf, update, draftComponents, onPlacement]);

  const insertionTarget = useCallback(({ sectionId, narrative, cursor }) => {
    const section = docRef.current.bolumler.find((item) => item.kimlik === sectionId);
    const live = cursor && livePlacement(getView(sectionId), cursor);
    return { section, live, stale: !section || (cursor && !live) || (narrative && narrative !== insertionKey(section)) };
  }, [docRef, getView]);

  const insert = useCallback((sectionId, spec, konum, narrative, cursor) => {
    const { section, live, stale } = insertionTarget({ sectionId, narrative, cursor });
    if (!section || readOnly) return null;
    if (stale) {
      onNotice?.('Bölüm metni değişti. Ekleme konumunu yeniden seçin.');
      return null;
    }
    const problem = capacityProblem(sectionId, spec.tur);
    if (problem) { onNotice?.(problem); return null; }
    const reuse = spec.kaynak.tur === 'taslak' && spec.kaynak.bilesen.startsWith(`${sectionId}:`) ? spec.kaynak.bilesen : null;
    const id = reuse ?? allocate(sectionId, spec.tur);
    if (!id) return null;
    if (sectionOf(id)) { onNotice?.('Bu bileşen zaten raporda.'); return null; }
    const entry = { kimlik: id, kaynak: spec.kaynak, baslik: spec.baslik ?? null, cizim: spec.cizim ?? null };
    // Geri eklemede önce imleci dene. Sonda gövdesiz kalan başlığa geçerli bir sınır bul.
    const layout = insertLayoutEntry(layoutOf(section), entry, section.bloklar, konum, live)
      ?? (spec.tur === 'alt_baslik' ? insertLayoutEntry(layoutOf(section), entry, section.bloklar) : null);
    if (!layout) { onNotice?.(INVALID_PLACEMENT); return null; }
    if (!commit(sectionId, layout, `${TYPE_LABEL(spec.tur)} eklendi.`)) return null;
    onPlacement?.(sectionId, layout, { insert: id, cursor: layout.find((item) => item.kimlik === id).konum === konum ? cursor : null });
    setSelected(id);
    return id;
  }, [allocate, onNotice, capacityProblem, commit, insertionTarget, layoutOf, readOnly, sectionOf, onPlacement]);

  /** Rapordan kaldırılmış taslak bileşenleri (yeniden eklenebilir). */
  const removedDrafts = useMemo(() => {
    if (!enabled) return NO_LIST;
    const used = new Set(doc.bolumler.flatMap((section) => layoutOf(section).filter((entry) => entry.kaynak.tur === 'taslak').map((entry) => entry.kaynak.bilesen)));
    return (layoutData.taslakBilesenleri ?? []).filter((item) => !used.has(item.bilesen.kimlik));
  }, [doc.bolumler, enabled, layoutData, layoutOf]);

  useEffect(() => { if (selected && !previews.has(selected)) setSelected(null); }, [previews, selected]);

  const edit = useCallback((kimlik) => { if (onEdit?.(kimlik) !== false) setSelected(kimlik); }, [onEdit]);

  return {
    enabled, originals: bySection, required, validateLocal, availableEntries, restoreEntries, layoutOf, previews, captions, selected, setSelected, edit, move, moveToSection, place, update, remove, convert, insert, insertionTarget,
    conversionOptions, capacityProblem, removedDrafts, draftComponents, onDragEnd, measures: layoutData?.olcuKatalogu ?? NO_LIST, describe, readOnly
  };
}

/** Bölüm içindeki bileşen kartı: seçim, sürükleme tutamağı, yukarı/aşağı ve Alt+Ok ile taşıma. */
export function LayoutCard({ preview, editing, captions, partialRefs, report, index, total }) {
  const { entry, component, error } = preview;
  const selected = editing.selected === entry.kimlik;
  const editable = !editing.readOnly;
  const grip = useRef(null);
  useEffect(() => {
    const card = grip.current?.closest('.ers-lc');
    return () => {
      if (card?.classList.contains('is-dragging')) document.documentElement.classList.remove('ers-dragging-component');
    };
  }, [editable]);
  const label = editing.describe(entry.kimlik);
  const origin = entry.kaynak.tur === 'yonetici' ? 'Yönetici notu' : entry.kaynak.tur === 'olcu' ? 'Yönetici · yetkili ölçülerden'
    : entry.kaynak.bilesen !== entry.kimlik || entry.baslik || entry.cizim || entry.boyut ? 'Bilgin önerisi · yönetici düzenledi' : 'Bilgin önerisi';
  const move = (event, delta) => {
    const target = event.currentTarget;
    if (editing.move(entry.kimlik, delta)) requestAnimationFrame(() => target.focus());
  };
  const onKeyDown = (event) => {
    if (event.target !== event.currentTarget) return;
    if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown') && editable) {
      event.preventDefault();
      move(event, event.key === 'ArrowUp' ? -1 : 1);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      editing.edit(entry.kimlik);
    }
  };
  return <div className={`ers-lc${selected ? ' is-selected' : ''}${error ? ' is-error' : ''}`} data-ers-yer={entry.kimlik} tabIndex={0} role="group"
    aria-roledescription="rapor bileşeni" aria-label={`${label}, ${origin}. ${index + 1}/${total}.${editable ? ' Seçmek için Enter, taşımak için Alt ve yukarı ya da aşağı ok.' : ''}`}
    onKeyDown={onKeyDown} onClick={(event) => { if (!event.target.closest('button')) editing.setSelected(entry.kimlik); }}>
    {editable && <div className="ers-lc-bar">
      <button type="button" ref={grip} className="ers-lc-grip" draggable aria-label={`${label} bileşenini sürükle`} title="Sürükleyerek paragraflar arasına ya da başka bölüme taşıyın"
        onDragStart={(event) => {
          event.dataTransfer.setData(COMPONENT_DRAG_TYPE, entry.kimlik);
          event.dataTransfer.effectAllowed = 'move';
          event.currentTarget.closest('.ers-lc')?.classList.add('is-dragging');
          document.documentElement.classList.add('ers-dragging-component');
        }}
        onDragEnd={(event) => {
          event.currentTarget.closest('.ers-lc')?.classList.remove('is-dragging');
          document.documentElement.classList.remove('ers-dragging-component');
          editing.onDragEnd?.();
        }}><Icons.Grip size={14} aria-hidden="true" /></button>
      <span className="ers-lc-label">{label}<small>{origin}</small></span>
      {component?.kaynaklar?.length > 0 && <span className="ers-lc-refs" title={reportSourceLabel(component.kaynaklar)}><Icons.Link size={11} aria-hidden="true" />{component.kaynaklar.length} kanıt</span>}
      <span className="ers-lc-actions">
        <button type="button" className="ers-lc-btn" onClick={(event) => move(event, -1)} aria-label={`${label} bileşenini yukarı taşı`} title="Yukarı taşı (Alt+↑)"><Icons.ArrowUp size={13} aria-hidden="true" /></button>
        <button type="button" className="ers-lc-btn" onClick={(event) => move(event, 1)} aria-label={`${label} bileşenini aşağı taşı`} title="Aşağı taşı (Alt+↓)"><Icons.ArrowDown size={13} aria-hidden="true" /></button>
        <button type="button" className="ers-lc-btn is-edit" onClick={() => editing.edit(entry.kimlik)} aria-pressed={selected} aria-label={`${label} bileşenini düzenle`}><Icons.Edit size={13} aria-hidden="true" />Düzenle</button>
      </span>
    </div>}
    {component ? <ReportComponent component={component} entry={entry} captions={captions} partialRefs={partialRefs} report={report} />
      : <p className="ers-lc-error" role="alert"><Icons.Alert size={13} aria-hidden="true" /> {error}</p>}
  </div>;
}

/** Bölüm editörünün widget kökleri için portallar. */
export function LayoutPortals({ layout, hosts, editing, captions, partialRefs, report }) {
  return layout.map((entry, index) => {
    const host = hosts.get(entry.kimlik);
    const preview = editing.previews.get(entry.kimlik);
    if (!host || !preview) return null;
    return createPortal(<LayoutCard preview={preview} editing={editing} captions={captions} partialRefs={partialRefs} report={report} index={index} total={layout.length} />, host, entry.kimlik);
  });
}

function ConversionButtons({ editing, entry }) {
  const current = parseRichTextLayoutId(entry.kimlik).tur;
  const options = editing.conversionOptions(entry);
  if (!REPORT_LAYOUT_DATA_TYPES.includes(current)) return <p className="ers-hint">Metin bileşenleri dönüştürülmez; taşınabilir ya da kaldırılabilir.</p>;
  const currentDrawing = editing.previews.get(entry.kimlik)?.component?.veri?.cizim ?? null;
  const described = options.map((option) => {
    const active = option.tur === current && (option.tur !== 'grafik' || option.cizim === currentDrawing);
    const label = option.tur === 'grafik' ? REPORT_LAYOUT_CHART_LABELS[option.cizim] : TYPE_LABEL(option.tur);
    const capacity = option.tur !== current ? editing.capacityProblem(editing.previews.get(entry.kimlik).section, option.tur, entry.kimlik) : null;
    const titleLoss = option.tur === 'gosterge_karti' && entry.baslik ? 'Kartta özel başlık korunamaz. Önce başlığı sıfırlayın.' : null;
    return { ...option, active, label, reason: active ? null : (option.neden ?? capacity ?? titleLoss) };
  });
  // Uygun olmayan biçimler aynı gerekçeyle bir kez açıklanır; düğmeler etkisiz kalır ve gerekçeye bağlanır.
  const reasons = [];
  for (const option of described.filter((item) => item.reason)) {
    const group = reasons.find((item) => item.reason === option.reason);
    if (group) group.options.push(option);
    else reasons.push({ reason: option.reason, options: [option] });
  }
  const button = (option, describedBy) => <button type="button" className={`ers-cp-option${option.active ? ' is-active' : ''}`} aria-pressed={option.active}
    aria-disabled={option.active || undefined} disabled={Boolean(option.reason) || editing.readOnly} aria-describedby={describedBy}
    onClick={() => !option.active && editing.convert(entry.kimlik, option.tur, option.cizim)}>{option.label}</button>;
  return <>
    <ul className="ers-cp-options" aria-label="Gösterim biçimi">
      {described.filter((option) => !option.reason).map((option) => <li key={`${option.tur}:${option.cizim}`}>{button(option)}</li>)}
    </ul>
    {reasons.length > 0 && <div className="ers-cp-unavailable">
      <p>Bu veriyle uygun olmayan biçimler</p>
      <ul>{reasons.map((group, index) => {
        const id = `ers-cp-neden-${entry.kimlik.replace(/[^a-z0-9]/giu, '-')}-${index}`;
        return <li key={id}>
          <span className="ers-cp-unavailable-options">{group.options.map((option) => <React.Fragment key={`${option.tur}:${option.cizim}`}>{button(option, id)}</React.Fragment>)}</span>
          <small id={id}>{group.reason}</small>
        </li>;
      })}</ul>
    </div>}
  </>;
}

const CHART_SIZES = ['otomatik', 'kompakt', 'standart', 'tam'];

/** Grafik boyutu: değerleri ve kanıtı değiştirmez, model çağrısı yapmaz; tercih düzen girdisinde saklanır. */
function SizeOptions({ editing, entry, chart }) {
  const current = entry.boyut ?? 'otomatik';
  const { nameOf, grafikOlcusu } = React.useContext(MeasureLookup);
  const automatic = chart ? reportChartLayout({ ...reportChartEvidenceLabels({ ...chart, boyut: undefined }, nameOf), yerlesim: { olcu: grafikOlcusu } }).boyut : null;
  return <div className="ers-cp-sizes" role="radiogroup" aria-label="Grafik boyutu">
    {CHART_SIZES.map((size) => {
      const active = size === current;
      const label = REPORT_CHART_SIZE_LABELS[size];
      return <button key={size} type="button" role="radio" aria-checked={active} className={`ers-cp-size${active ? ' is-active' : ''}`}
        disabled={editing.readOnly} tabIndex={active ? 0 : -1}
        onKeyDown={(event) => {
          const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
          if (!step) return;
          event.preventDefault();
          const index = (CHART_SIZES.indexOf(current) + step + CHART_SIZES.length) % CHART_SIZES.length;
          const next = CHART_SIZES[index];
          if (editing.update(entry.kimlik, { boyut: next === 'otomatik' ? null : next }, `Grafik boyutu: ${REPORT_CHART_SIZE_LABELS[next]}; değerler değişmedi.`)) {
            event.currentTarget.parentElement?.querySelectorAll('[role="radio"]')[index]?.focus();
          }
        }}
        onClick={() => !active && editing.update(entry.kimlik, { boyut: size === 'otomatik' ? null : size }, `Grafik boyutu: ${label}; değerler değişmedi.`)}>
        {label}{size === 'otomatik' && automatic ? <small> ({REPORT_CHART_SIZE_LABELS[automatic].toLocaleLowerCase('tr-TR')})</small> : null}
      </button>;
    })}
  </div>;
}

const textLength = (value) => Array.from(value.normalize('NFC').trim()).length;
const validTitle = (value) => validComponentText(value) && textLength(value) <= RICH_TEXT_LAYOUT_LIMITS.titleChars;
const validNote = (value) => validComponentText(value) && textLength(value) <= RICH_TEXT_LAYOUT_LIMITS.calloutChars;

function TitleField({ editing, entry }) {
  const field = useRef(null);
  const original = editing.draftComponents.get(entry.kaynak.bilesen)?.veri?.baslik ?? REPORT_LAYOUT_DEFAULT_TITLE;
  const [input, setInput] = useState(null);
  const value = input ?? entry.baslik ?? original;
  const change = (next) => {
    setInput(next);
    if (!validTitle(next)) return;
    const title = next.trim().normalize('NFC');
    const baslik = title === original ? null : title;
    if (baslik !== entry.baslik) editing.update(entry.kimlik, { baslik }, 'Başlık güncellendi.');
  };
  return <div className="ers-cp-field"><label><span>{parseRichTextLayoutId(entry.kimlik).tur === 'grafik' ? 'Şekil yazısı' : 'Tablo başlığı'}</span>
    <input ref={field} type="text" value={value} disabled={editing.readOnly}
      onChange={(event) => change(event.target.value)} onBlur={() => setInput(null)}
      onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); setInput(null); } }} />
    {!validTitle(value) && <small role="alert">Görünür karakterlerle en çok {RICH_TEXT_LAYOUT_LIMITS.titleChars} karakterlik tek satırlık bir başlık yazın.</small>}
    </label>
    {entry.baslik && <button type="button" className="btn" disabled={editing.readOnly}
      onClick={() => { setInput(null); if (editing.update(entry.kimlik, { baslik: null }, 'Özgün başlık geri getirildi.')) field.current?.focus(); }}><Icons.Undo size={14} aria-hidden="true" /> Başlığı sıfırla</button>}
    <small>{textLength(value)}/{RICH_TEXT_LAYOUT_LIMITS.titleChars} · Değerler ve kaynak notu değişmez.</small>
  </div>;
}

function CalloutFields({ editing, entry }) {
  const [input, setInput] = useState(null);
  const text = input ?? entry.kaynak.metin;
  const save = (change) => editing.update(entry.kimlik, { kaynak: { ...entry.kaynak, ...change } }, 'Vurgu güncellendi.');
  return <>
    <label className="ers-cp-field"><span>Nitelik</span>
      <select value={entry.kaynak.nitelik} disabled={editing.readOnly} onChange={(event) => save({ nitelik: event.target.value })}>
        {HIGHLIGHT_KINDS.map((kind) => <option key={kind} value={kind}>{REPORT_HIGHLIGHT_LABELS[kind]}</option>)}
      </select>
    </label>
    <label className="ers-cp-field"><span>Metin</span>
      <textarea rows={4} value={text} disabled={editing.readOnly} onChange={(event) => {
          const next = event.target.value;
          setInput(next);
          if (validNote(next) && next.trim() !== entry.kaynak.metin && !save({ metin: next.trim() })) setInput(null);
        }} onBlur={() => setInput(null)} />
      {!validNote(text) && <small role="alert">Not tek satır olmalı, en çok {RICH_TEXT_LAYOUT_LIMITS.calloutChars} karakter içermeli ve görünmez karakter içermemeli.</small>}
      <small>{textLength(text)}/{RICH_TEXT_LAYOUT_LIMITS.calloutChars} · Yönetici notu olarak yazılır; kanıt göstermez.</small>
    </label>
  </>;
}

function MeasurePicker({ editing, adding, onDone }) {
  const { valueOf } = React.useContext(MeasureLookup);
  const { sectionId, konum, narrative, cursor, tur: type } = adding;
  const [picked, setPicked] = useState([]);
  const [title, setTitle] = useState('');
  const values = picked.map((ref) => editing.measures.find((entry) => entry.kimlik === ref)).filter(Boolean);
  const limit = type === 'gosterge_karti' ? REPORT_COMPONENT_LIMITS.cards : RICH_TEXT_LAYOUT_LIMITS.measures;
  let problem = title && !validTitle(title) ? `Görünür karakterlerle en çok ${RICH_TEXT_LAYOUT_LIMITS.titleChars} karakterlik tek satırlık bir başlık yazın.` : null;
  if (values.length) {
    try { buildMeasureComponentData(type, values, { baslik: title.trim() || null }); } catch (error) {
      if (!(error instanceof ReportLayoutError)) throw error;
      problem = error.reason;
    }
  }
  const capacity = editing.capacityProblem(sectionId, type);
  return <div className="ers-cp-picker">
    <p className="ers-hint">Değerler sunucunun yetkili Rota kayıtlarından çözdüğü ölçülerdir; eksik değer seçilemez ve sıfır yazılmaz.</p>
    {type !== 'gosterge_karti' && <label className="ers-cp-field"><span>{type === 'grafik' ? 'Şekil yazısı' : 'Tablo başlığı'}</span>
      <input type="text" autoFocus={!adding.drawer} value={title} disabled={editing.readOnly} placeholder="Seçilen göstergeler" onChange={(event) => setTitle(event.target.value)} /></label>}
    {editing.measures.length === MEASURE_CATALOG_LIMIT && <p className="ers-hint">Katalog en fazla {MEASURE_CATALOG_LIMIT} yetkili ölçü gösterir.</p>}
    <fieldset disabled={editing.readOnly} className="ers-cp-measures"><legend>Ölçüler ({picked.length}/{limit})</legend>
      {editing.measures.map((measure) => {
        const missing = measure.olcu.tur !== 'deger';
        return <label key={measure.kimlik} className={missing ? 'is-missing' : ''}>
          <input type="checkbox" autoFocus={!adding.drawer && type === 'gosterge_karti' && measure === editing.measures.find((item) => item.olcu.tur === 'deger')} disabled={missing || (picked.length >= limit && !picked.includes(measure.kimlik))} checked={picked.includes(measure.kimlik)}
            onChange={(event) => setPicked((list) => (event.target.checked ? [...list, measure.kimlik] : list.filter((ref) => ref !== measure.kimlik)))} />
          <span>{measure.etiket}
            {measure.olcu.kapsam?.tur === 'proje' && !measure.etiket.endsWith(measure.olcu.kapsam.kimlik) && <> · {measure.olcu.kapsam.kimlik}</>}{measure.kismi ? ' · Kısmi (yalnızca görünür görevler)' : ''}</span><strong>{formatReportMeasure(measure.olcu, reportShareParts(measure.olcu, valueOf))}</strong>
        </label>;
      })}
    </fieldset>
    {(problem || capacity) && <p className="ers-cp-reason" role="status">{capacity ?? problem}</p>}
    <div className="ers-cp-row">
      <button type="button" className="btn" onClick={onDone}><Icons.Close size={14} aria-hidden="true" /> Vazgeç</button>
      <button type="button" className="btn primary" disabled={editing.readOnly || !values.length || Boolean(problem) || Boolean(capacity)}
        onClick={() => { if (editing.insert(sectionId, { tur: type, kaynak: { tur: 'olcu', olculer: picked }, baslik: title.trim() || null }, konum, narrative, cursor)) onDone(); }}><Icons.Plus size={14} aria-hidden="true" /> Ekle</button>
    </div>
  </div>;
}

/** Ekleme menüsü: yönetici vurgusu, ölçülerden veri bileşeni ya da kaldırılmış taslak bileşeni. */
export function InsertMenu({ editing, sectionId, sectionTitle, konum, onPick, onClose }) {
  const ref = useRef(null);
  useEffect(() => {
    (ref.current?.querySelector('button:not(:disabled)') ?? ref.current)?.focus();
  }, []);
  useEffect(() => {
    const close = (event) => { if (!ref.current?.parentElement?.contains(event.target)) onClose(); };
    document.addEventListener('pointerdown', close);
    document.addEventListener('focusin', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('focusin', close);
    };
  }, [onClose]);
  const item = (key, label, hint, type, action) => {
    const problem = editing.capacityProblem(sectionId, type);
    const Icon = Icons[COMPONENT_ICONS[type]];
    return <li key={key}><button type="button" role="menuitem" disabled={editing.readOnly || Boolean(problem)} onClick={action} title={problem ?? hint}>
      <Icon size={15} aria-hidden="true" /><strong>{label}</strong><small>{problem ?? hint}</small></button></li>;
  };
  return <div className="ers-insert-menu" ref={ref} tabIndex={-1} role="menu" aria-label={`${sectionTitle} bölümüne bileşen ekle`}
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
        `${bilesen.veri?.baslik ?? bilesen.veri?.metin?.slice(0, 48) ?? bilesen.veri?.ogeler?.[0]?.metin?.slice(0, 48) ?? 'Bilgin önerisi'}${bolum !== sectionId ? ' · başka bölümden' : ''} · ${bilesen.kimlik}`, bilesen.tur,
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
      <MeasurePicker editing={editing} adding={adding} onDone={onAddingDone} />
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
    {['tablo', 'grafik'].includes(type) && component && <TitleField key={entry.kimlik} editing={editing} entry={entry} />}
    {entry.kaynak.tur === 'yonetici' && <CalloutFields key={entry.kimlik} editing={editing} entry={entry} />}
    <section className="ers-cp-group" aria-label="Gösterim biçimi"><h4>Gösterim</h4><ConversionButtons editing={editing} entry={entry} /></section>
    {type === 'grafik' && component && <section className="ers-cp-group" aria-label="Grafik boyutu"><h4>Boyut</h4>
      <SizeOptions editing={editing} entry={entry} chart={component.veri} />
      <small className="ers-hint">Boyut Stüdyo ve Word belgesinde aynı uygulanır; değerler, kanıt ve sıralama değişmez. Belgenin grafik ölçüsü izin veriyorsa otomatik boyuttaki iki kısa grafik incelemede ve Word’de yan yana gelir.</small>
    </section>}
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
      <ul>{refs.map((ref) => <li key={ref}><code>{ref}</code> {evidenceById.get(ref)?.etiket ?? ''}</li>)}</ul></details>}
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
      <select value={kind} disabled={editing.readOnly} onChange={(event) => setKind(event.target.value)}>{HIGHLIGHT_KINDS.map((item) => <option key={item} value={item}>{REPORT_HIGHLIGHT_LABELS[item]}</option>)}</select></label>
    <label className="ers-cp-field"><span>Metin</span>
      <textarea rows={4} value={text} disabled={editing.readOnly} onChange={(event) => setText(event.target.value)} autoFocus={!adding.drawer} />
      {text && !validNote(text) && <small role="alert">Not tek satır olmalı, en çok {RICH_TEXT_LAYOUT_LIMITS.calloutChars} karakter içermeli ve görünmez karakter içermemeli.</small>}
      <small>{textLength(text)}/{RICH_TEXT_LAYOUT_LIMITS.calloutChars} · Word belgesinde “Yönetici notu” olarak yazılır.</small></label>
    {capacity && <p className="ers-cp-reason" role="status">{capacity}</p>}
    <div className="ers-cp-row">
      <button type="button" className="btn" onClick={onDone}><Icons.Close size={14} aria-hidden="true" /> Vazgeç</button>
      <button type="button" className="btn primary" disabled={editing.readOnly || !validNote(text) || Boolean(capacity)}
        onClick={() => { if (editing.insert(adding.sectionId, { tur: 'vurgu_kutusu', kaynak: { tur: 'yonetici', nitelik: kind, metin: text.trim() } }, adding.konum, adding.narrative, adding.cursor)) onDone(); }}><Icons.Plus size={14} aria-hidden="true" /> Ekle</button>
    </div>
  </div>;
}

export { layoutDerivationKey };
