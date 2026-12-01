import 'server-only';
import { bindReportDraft } from '../../../domain/ai/report/reportProvenance.js';
import {
  draftToRichTextDocument,
  RichTextError,
  richTextBlocksToDraftParagraphs,
  richTextSectionKey,
  validateRichTextDocument
} from '../../../domain/ai/report/reportRichText.js';

/**
 * Bilgin Aşama 4I-D — yöneticinin düzenlediği zengin metnin doğrulanmış taslağa uygulanması (sunucu).
 *
 * Güven sınırı: istemci yalnızca anlatı bölümlerinin zengin metnini gönderebilir. Sunucuya ait gösterge kartları,
 * tablolar, grafik, kaynak notu, köken ve bölüm yapısı bu gösterimde yoktur; plan dışı ya da sırası değişmiş bölüm,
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
 * @returns {object} Kanonik belge.
 */
export function validateStudioDocument(document, originalDraft) {
  try {
    return validateRichTextDocument(document, { sectionIds: originalDraft.bolumler.map((section) => section.kimlik) });
  } catch (error) {
    if (error instanceof RichTextError) throw new StudioEditError(error.code, error.path);
    throw error;
  }
}

/** Özgün taslağa göre içeriği değişen bölüm kimlikleri (kanonik gösterim karşılaştırması). */
export function editedSectionIds(original, current) {
  const originalKeys = new Map(original.bolumler.map((section) => [section.kimlik, richTextSectionKey(section)]));
  return current.bolumler.filter((section) => originalKeys.get(section.kimlik) !== richTextSectionKey(section)).map((section) => section.kimlik);
}

/**
 * Kanonik belgeyi belge üreticisinin kabul ettiği, köken bağlı taslağa çevirir.
 *
 * @param {{ originalDraft: object, originalDocument: object, document: object, plan: object, evidencePackage: object }} input - Girdiler.
 * @returns {{ draft: object, editedSections: string[] }} Bağlı taslak ve düzenlenen bölümler.
 */
export function applyStudioDocument({ originalDraft, originalDocument, document, plan, evidencePackage }) {
  const planSections = new Map(plan.bolumler.map((section) => [section.kimlik, section]));
  const originalSections = new Map(originalDraft.bolumler.map((section) => [section.kimlik, section]));
  const originalKeys = new Map(originalDocument.bolumler.map((section) => [section.kimlik, richTextSectionKey(section)]));
  const edited = [];
  const sections = [];
  for (const section of document.bolumler) {
    const planSection = planSections.get(section.kimlik);
    const original = originalSections.get(section.kimlik);
    if (!planSection || !original) throw new StudioEditError('STUDIO_EDIT_SECTION', section.kimlik);
    if (originalKeys.get(section.kimlik) === richTextSectionKey(section)) {
      sections.push(original);
      continue;
    }
    edited.push(section.kimlik);
    if (!section.bloklar.length) {
      // Zorunlu bölüm boşaltılamaz; isteğe bağlı bölüm boşaltılırsa başlığıyla birlikte kaldırılır.
      if (planSection.zorunlu) throw new StudioEditError('STUDIO_EDIT_REQUIRED_SECTION_EMPTY', section.kimlik);
      continue;
    }
    const highlight = section.one_cikan_tespit
      ? Object.freeze({ metin: section.one_cikan_tespit, kanitlar: original.one_cikan_tespit?.kanitlar ?? Object.freeze([]) })
      : null;
    sections.push(Object.freeze({
      kimlik: section.kimlik,
      baslik: planSection.baslik,
      paragraflar: Object.freeze(richTextBlocksToDraftParagraphs(section.bloklar)),
      one_cikan_tespit: highlight
    }));
  }
  const editedSet = new Set(edited);
  const draft = Object.freeze({
    sozlesme: originalDraft.sozlesme,
    bolumler: Object.freeze(sections),
    // Yazar beyanı yalnızca değişmeyen bölümler için geçerlidir; düzenlenen metne taşınmaz.
    iddialar: Object.freeze(originalDraft.iddialar.filter((claim) => !editedSet.has(claim.bolum))),
    uyarilar: Object.freeze(originalDraft.uyarilar.filter((warning) => ![...editedSet].some((id) => String(warning.yol ?? '').startsWith(id))))
  });
  return { draft: bindReportDraft(draft, plan, evidencePackage), editedSections: edited };
}

export { draftToRichTextDocument };
