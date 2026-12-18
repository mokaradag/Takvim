import 'server-only';
import { bindReportDraft, reportDraftMatchesSources } from '../../../domain/ai/report/reportProvenance.js';
import { conversionEvidenceCheck, reportCompositionKnownRefs, ReportComponentError, validateReportComponent } from '../../../domain/ai/report/reportComponentComposition.js';
import { componentConversionLabels, materializeLayoutEntry, layoutAfterBlockRangeReplace, layoutAfterNarrativeReplace, reportMeasureCatalog, ReportLayoutError } from '../../../domain/ai/report/reportCompositionEditing.js';
import {
  canonicalRichTextRuns,
  draftToRichTextDocument,
  RichTextError,
  richTextBlocksToDraftParagraphs,
  hasRichTextBody,
  richTextBlockText,
  richTextNarrativeKey,
  sanitizeRichTextInput,
  validateRichTextDocument
} from '../../../domain/ai/report/reportRichText.js';

/**
 * Bilgin Aşama 4I-D — yöneticinin düzenlediği zengin metnin doğrulanmış taslağa uygulanması (sunucu).
 *
 * Güven sınırı: istemci yalnızca anlatı bölümlerinin zengin metnini gönderebilir. Sunucuya ait gösterge kartları,
 * tablolar, grafik, kaynak notu, köken ve bölüm yapısı bu gösterimde yoktur; plan dışı ya da sırası izinsiz değişmiş bölüm,
 * boşaltılmış zorunlu bölüm ve sınır dışı içerik reddedilir. Düzenlenmeyen bölüm özgün yazar çıktısıyla (iddia eki
 * dahil) aynen kalır; düzenlenen bölümün önceki doğrulaması ve yazar iddiaları ona taşınmaz. Sonuç, aynı plan ve
 * kanıt paketine süreç içi köken bağıyla bağlanır; belge üreticisi bağsız taslağı reddeder.
 */

/** Düzenleme uygulama hatası: kararlı kod taşır, metin yansıtmaz. */
export class StudioEditError extends Error {
  constructor(code, path = null) {
    super('Düzenlenen rapor metni kabul edilmedi.');
    this.name = 'StudioEditError';
    this.code = code;
    this.path = path;
  }
}

/**
 * Ham düzenleyici belgesini özgün taslağın bölüm yapısına göre doğrular.
 *
 * @param {unknown} document - İstemciden gelen belge.
 * @param {object} originalDraft - Yazarın doğrulanmış özgün taslağı.
 * @param {readonly string[]|null} movableSectionIds - Yer değiştirebilen bölümler. Stüdyo hizmeti bunları plandan
 *   hesaplar (`reportMovableSections`); bu modül yazar modüllerini içe aktarmaz.
 * @returns {object} Kanonik belge.
 */
export function validateStudioDocument(document, originalDraft, movableSectionIds = null) {
  try {
    return validateRichTextDocument(document, {
      sectionIds: originalDraft.bolumler.map((section) => section.kimlik),
      // 4I-E4A: özel yapıda açılış ile kapanış arasındaki bölümler yer değiştirebilir (sabit bölümler yerinde kalır).
      movableSectionIds,
      originals: new Map(originalDraft.bolumler.map((section) => [section.kimlik, section.bilesenler]))
    });
  } catch (error) {
    if (error instanceof RichTextError) throw new StudioEditError(error.code, error.path);
    throw error;
  }
}

/** Özgün taslağa göre içeriği değişen bölüm kimlikleri (kanonik gösterim karşılaştırması). */
export function editedSectionIds(original, current) {
  // Yalnızca anlatı değişikliği bölümü "düzenlenmiş" yapar; bileşen yerleşimi yazar beyanlarını düşürmez.
  const originalKeys = new Map(original.bolumler.map((section) => [section.kimlik, richTextNarrativeKey(section)]));
  return current.bolumler.filter((section) => originalKeys.get(section.kimlik) !== richTextNarrativeKey(section)).map((section) => section.kimlik);
}

/**
 * Önerinin, kaydedilmiş belgenin üzerinde uygulandığında metin sınırlarına uyduğunu doğrular. `movableSectionIds`,
 * kaydedilmiş belgenin bölüm sırasını doğrulamak için Stüdyo hizmetinden gelir.
 */
export function validateStudioRefinement(entry, section, proposal, selection, movableSectionIds = null, range = null) {
  let blocks;
  let layout = null;
  if (proposal.bloklar) {
    // 4I-E4B dönüşümü: öneri blokları bölümün tamamının ya da seçili blok aralığının yerine geçer.
    const replacement = proposal.bloklar.map(({ tur, metin }) => ({ tur, parcalar: [{ metin }] }));
    blocks = range ? [...section.bloklar.slice(0, range.ilk), ...replacement, ...section.bloklar.slice(range.son + 1)] : replacement;
    if (section.bilesenler) {
      layout = range ? layoutAfterBlockRangeReplace(section.bilesenler, range, replacement.length, blocks) : layoutAfterNarrativeReplace(section.bilesenler, blocks);
      if (!layout) throw new StudioEditError('RICH_TEXT_LAYOUT', section.kimlik);
    }
  } else if (selection) {
    const { blockIndex, from, to } = selection;
    const block = section.bloklar[blockIndex];
    const before = [];
    const after = [];
    let replacement = null;
    let offset = 0;
    for (const run of block.parcalar) {
      const end = offset + run.metin.length;
      if (offset < from) before.push({ ...run, metin: run.metin.slice(0, from - offset) });
      if (!replacement && end > from) replacement = { ...run, metin: proposal.metin };
      if (end > to) after.push({ ...run, metin: run.metin.slice(Math.max(0, to - offset)) });
      offset = end;
    }
    const parcalar = canonicalRichTextRuns([...before, replacement, ...after]);
    blocks = section.bloklar.map((item, index) => index === blockIndex ? { ...item, parcalar } : item);
  } else {
    blocks = proposal.paragraflar.map((metin) => ({ tur: 'paragraf', parcalar: [{ metin }] }));
  }
  const document = validateStudioDocument({
    ...entry.belge,
    // Bileşen yerleşimi yeni anlatıya taşınır: konum yeni blok sayısını aşamaz ve listeyi bölemez.
    bolumler: entry.belge.bolumler.map((item) => item.kimlik === section.kimlik ? {
      ...item, bloklar: blocks,
      ...(layout ? { bilesenler: layout } : !selection && !proposal.bloklar && item.bilesenler ? { bilesenler: layoutAfterNarrativeReplace(item.bilesenler, blocks) } : {})
    } : item)
  }, entry.draft, movableSectionIds);
  requireStudioNarrative(document, entry.plan);
}

export function requireStudioNarrative(document, plan) {
  const required = new Set(plan.bolumler.filter((section) => section.zorunlu).map((section) => section.kimlik));
  for (const section of document.bolumler) {
    if (required.has(section.kimlik) && !hasRichTextBody(section)) {
      throw new StudioEditError('STUDIO_EDIT_REQUIRED_SECTION_EMPTY', section.kimlik);
    }
  }
}

/**
 * 4I-E4A yönetici düzeni: açık düzeni olan bölümün serbest bileşenlerini sunucu, özgün taslak bileşenlerinden ya da
 * yetkili ölçülerden kurar ve bileşen sözleşmesiyle doğrular. İstemci değer göndermez; düzen yalnızca kimlik, konum,
 * kaynak ve sunum özelliği taşır. Düzeni olmayan bölüm taslak bileşenlerini aynen (konumsuz) taşır.
 */
function studioLayout(originalDraft, plan, evidencePackage, sourcePackage, savedDocument, document, clearedEntries) {
  let context = null;
  const prepare = () => {
    if (context) return context;
    const originals = originalDraft.bolumler.flatMap((section) => section.bilesenler ?? []);
    context = {
      checkChart: conversionEvidenceCheck(evidencePackage),
      draftComponents: new Map(originals.map((component) => [component.kimlik, component])),
      conversionLabels: componentConversionLabels(originals, evidencePackage),
      measures: new Map(reportMeasureCatalog(evidencePackage).map((entry) => [entry.kimlik, entry])),
      knownRefs: reportCompositionKnownRefs(evidencePackage, sourcePackage),
      chunkSources: sourcePackage ? new Map(sourcePackage.parcalar.map((chunk) => [chunk.kimlik, chunk.kaynak])) : null
    };
    return context;
  };
  return {
    sectionComponents(section, original, planSection) {
      if (!Array.isArray(section.bilesenler)) return original.bilesenler ?? null;
      // Düzen yalnızca bileşenli (`4i-kompozisyon-3`) taslakta anlamlıdır.
      if (!plan.bilesenler) throw new StudioEditError('STUDIO_EDIT_LAYOUT', section.kimlik);
      const { draftComponents, measures, knownRefs, chunkSources, conversionLabels } = prepare();
      const bolum = { kimlik: section.kimlik, rol: planSection.rol, kaynak_izni: Array.isArray(planSection.ek_kaynaklar) ? planSection.ek_kaynaklar : null };
      return Object.freeze(section.bilesenler.map((entry, index) => {
        try {
          const candidate = materializeLayoutEntry(entry, { checkChart: context.checkChart, draftComponents, measures, conversionLabels, savedDocument, document, clearedEntries });
          const component = validateReportComponent({ ...candidate, sira: index + 1 }, { bolum, koken: candidate.sahip, knownRefs, chunkSources, deriveRefs: true, generated: true });
          return Object.freeze({ ...component, konum: entry.konum });
        } catch (error) {
          if (error instanceof ReportLayoutError || error instanceof ReportComponentError) throw new StudioEditError('STUDIO_EDIT_LAYOUT', entry.kimlik);
          throw error;
        }
      }));
    }
  };
}

/**
 * Kanonik belgeyi belge üreticisinin kabul ettiği, köken bağlı taslağa çevirir.
 *
 * @param {{ originalDraft: object, originalDocument: object, document: object, plan: object, evidencePackage: object }} input - Girdiler.
 * @returns {{ draft: object, editedSections: string[] }} Bağlı taslak ve düzenlenen bölümler.
 */
export function applyStudioDocument({ originalDraft, originalDocument, document, plan, evidencePackage, sourcePackage = null, savedDocument = originalDocument, clearedEntries }) {
  if (!reportDraftMatchesSources(originalDraft, sourcePackage)) throw new StudioEditError('STUDIO_EDIT_SOURCE_BINDING');
  requireStudioNarrative(document, plan);
  const planSections = new Map(plan.bolumler.map((section) => [section.kimlik, section]));
  const originalSections = new Map(originalDraft.bolumler.map((section) => [section.kimlik, section]));
  const originalRichSections = new Map(originalDocument.bolumler.map((section) => [section.kimlik, section]));
  const layout = studioLayout(originalDraft, plan, evidencePackage, sourcePackage, savedDocument, document, clearedEntries);
  const edited = [];
  const sections = [];
  for (const section of document.bolumler) {
    const planSection = planSections.get(section.kimlik);
    const original = originalSections.get(section.kimlik);
    const originalRich = originalRichSections.get(section.kimlik);
    if (!planSection || !original) throw new StudioEditError('STUDIO_EDIT_SECTION', section.kimlik);
    const components = layout.sectionComponents(section, original, planSection);
    if (originalRich && richTextNarrativeKey(originalRich) === richTextNarrativeKey(section)) {
      sections.push(Object.freeze({
        ...original,
        ...(components ? { bilesenler: components } : {}),
        paragraflar: Object.freeze(original.paragraflar.map((paragraph) => Object.freeze({
          ...paragraph, metin: sanitizeRichTextInput(paragraph.metin)
        }))),
        one_cikan_tespit: section.one_cikan_tespit
          ? Object.freeze({ ...original.one_cikan_tespit, metin: section.one_cikan_tespit }) : null
      }));
      continue;
    }
    edited.push(section.kimlik);
    // Boşaltılan isteğe bağlı bölüm başlığıyla birlikte kaldırılır.
    if (!section.bloklar.length) continue;
    const highlight = section.one_cikan_tespit
      ? Object.freeze({
        metin: section.one_cikan_tespit,
        kanitlar: section.one_cikan_tespit === originalRich?.one_cikan_tespit ? original.one_cikan_tespit.kanitlar : Object.freeze([])
      })
      : null;
    const originalTexts = (originalRich?.bloklar ?? []).map(richTextBlockText);
    const paragraphsWithFormat = richTextBlocksToDraftParagraphs(section.bloklar);
    const originalByText = new Map();
    for (const [index, text] of originalTexts.entries()) {
      const current = original.paragraflar[index];
      const match = originalByText.get(text);
      if (!match) {
        originalByText.set(text, { paragraph: current, originalPositions: [index], editedPositions: [] });
        continue;
      }
      match.originalPositions.push(index);
      if (match.paragraph && (match.paragraph.kanitlar.length !== current.kanitlar.length
        || match.paragraph.kanitlar.some((ref) => !current.kanitlar.includes(ref)))) match.paragraph = null;
    }
    paragraphsWithFormat.forEach((paragraph, index) => originalByText.get(paragraph.metin)?.editedPositions.push(index));
    const firstChanged = originalTexts.findIndex((text, index) => text !== paragraphsWithFormat[index]?.metin);
    const paragraphs = paragraphsWithFormat.map((paragraph, index) => {
      const match = originalByText.get(paragraph.metin);
      // Farklı atıfları olan özdeş metinlerde konum ve öncesindeki metin korunmuş olmalıdır.
      const samePositions = match && match.originalPositions.length === match.editedPositions.length
        && match.originalPositions.every((position, order) => position === match.editedPositions[order]);
      const matched = samePositions && (firstChanged < 0 || index < firstChanged) ? original.paragraflar[index] : match?.paragraph;
      return matched ? Object.freeze({ ...paragraph, kanitlar: matched.kanitlar }) : paragraph;
    });
    sections.push(Object.freeze({
      kimlik: section.kimlik,
      baslik: planSection.baslik,
      paragraflar: Object.freeze(paragraphs),
      one_cikan_tespit: highlight,
      ...(components ? { bilesenler: components } : {})
    }));
  }
  const editedSet = new Set(edited);
  const claimIndices = new Map();
  const claims = originalDraft.iddialar.filter((claim, index) => {
    if (editedSet.has(claim.bolum)) return false;
    claimIndices.set(index, claimIndices.size);
    return true;
  });
  const warnings = originalDraft.uyarilar.flatMap((warning) => {
    const path = String(warning.yol ?? '');
    const claim = /^\$\.iddialar\[(\d+)\]/u.exec(path);
    if (claim) {
      const index = claimIndices.get(Number(claim[1]));
      return index === undefined ? [] : [Object.freeze({ ...warning, yol: '$.iddialar[' + index + ']' + path.slice(claim[0].length) })];
    }
    return [...editedSet].some((id) => path.startsWith(id)) ? [] : [warning];
  });
  const draft = Object.freeze({
    sozlesme: originalDraft.sozlesme,
    bolumler: Object.freeze(sections),
    // Yazar beyanı yalnızca değişmeyen bölümler için geçerlidir; düzenlenen metne taşınmaz.
    iddialar: Object.freeze(claims),
    uyarilar: Object.freeze(warnings)
  });
  return { draft: bindReportDraft(draft, plan, evidencePackage, sourcePackage), editedSections: edited };
}

export { draftToRichTextDocument };
