import {
  formatReportSourceCellRange,
  parseReportSourceCellRange,
  reportSourceScopeKey,
  reportSourceColumnLetters
} from '../../../../domain/ai/report/reportSources.js';
import { sourceDecision } from './studioStructureModel.js';

/**
 * Bilgin Aşama 4I-E4B — kaynak inceleme penceresinin saf arayüz modeli (tarayıcı API'si kullanmaz).
 *
 * Kapsamın kararı ve ölçümü sunucudadır: buradaki denetimler yalnızca yöneticiye erken geri bildirim verir ve
 * gereksiz isteği önler. Sunucunun döndürdüğü önizleme tek doğruluk kaynağıdır; tarayıcı yalnızca seçimi önerir.
 */

const NUMBER = new Intl.NumberFormat('tr-TR');
const FILE_TYPE_LABELS = Object.freeze({ docx: 'Word belgesi', pdf: 'PDF belgesi', xlsx: 'Excel çalışma kitabı' });
export const INSPECTOR_GRID_LIMITS = Object.freeze({ satir: 200, sutun: 40 });
export const PAGE_STATE_LABELS = Object.freeze({ okundu: 'Okundu', kismi: 'Kısmen okundu', metinsiz: 'Metin yok' });

/** Önizlemenin başlık satırı: tür ve ölçüler (sunucunun sayımıyla). */
export function inspectionFacts(preview) {
  const summary = preview.ozet ?? {};
  let size;
  if (preview.dosyaTuru === 'pdf') {
    const read = summary.okunan_sayfa ?? 0;
    size = read === summary.sayfa ? `${NUMBER.format(summary.sayfa ?? 0)} sayfa` : `${NUMBER.format(summary.sayfa ?? 0)} sayfa · ${NUMBER.format(read)} sayfası okundu`;
  } else if (preview.dosyaTuru === 'xlsx') {
    const cells = preview.calismaSayfalari.reduce((total, sheet) => total + sheet.satirlar.reduce((sum, row) => sum + row.hucreler.length, 0), 0);
    size = `${NUMBER.format(summary.calisma_sayfasi ?? 0)} çalışma sayfası · ${NUMBER.format(cells)} dolu hücre`;
  } else {
    size = `${NUMBER.format(summary.paragraf ?? 0)} paragraf · ${NUMBER.format(summary.baslik ?? 0)} başlık · ${NUMBER.format(summary.tablo ?? 0)} tablo`;
  }
  const partial = preview.uyarilar.length > 0;
  return {
    tur: FILE_TYPE_LABELS[preview.dosyaTuru] ?? 'Belge',
    olcu: size,
    durum: partial ? 'Okundu, uyarılarla' : 'Tamamı okundu',
    kismi: partial,
    kapsam: preview.kapsam?.etiket ?? 'Tüm belge',
    karakter: preview.kapsam
      ? `${NUMBER.format(preview.kapsam.karakter ?? 0)} / ${NUMBER.format(preview.karakter)} karakter kullanılıyor`
      : `${NUMBER.format(preview.karakter)} karakter`
  };
}

/** Kaynağın rapor yapısındaki yeri: otomatik, rapor dışı ya da atandığı bölümler (görünen başlıklarla). */
export function inspectionPlacement(config, sourceId, rows = []) {
  if (!config) return null;
  const decision = sourceDecision(config, sourceId);
  if (decision.karar === 'haric') return 'Rapor dışı bırakıldı';
  if (decision.karar !== 'ata') return 'Bilgin uygun bölümlere yerleştirir';
  const titles = decision.bolumler.map((id) => rows.find((row) => row.kimlik === id)?.gorunenBaslik);
  if (titles.some((title) => !title)) return 'Bölüm ataması var. Bölüm adları şu anda gösterilemiyor.';
  return titles.length ? `Atandığı bölümler: ${titles.join(', ')}` : 'Bölüm seçilmedi';
}

// ------------------------------------------------------------------ PDF sayfa aralığı

/** Önizlemedeki mevcut kapsamdan düzenlenebilir sayfa seçimi. */
export function pdfSelectionFrom(preview) {
  const total = preview.sayfalar.length;
  return preview.kapsam?.tur === 'sayfa'
    ? { kip: 'aralik', ilk: String(preview.kapsam.sayfa[0]), son: String(preview.kapsam.sayfa[1]) }
    : { kip: 'tum', ilk: '1', son: String(total) };
}

/** Sayfa aralığı girdisinin denetimi; geçerliyse sayısal aralık, değilse Türkçe açıklama döner. */
export function pdfRangeCheck(selection, total) {
  if (selection.kip === 'tum') return { ok: true, sayfa: null };
  const first = /^\d{1,4}$/u.test(selection.ilk.trim()) ? Number(selection.ilk.trim()) : NaN;
  const last = /^\d{1,4}$/u.test(selection.son.trim()) ? Number(selection.son.trim()) : NaN;
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last)) return { ok: false, mesaj: 'İlk ve son sayfayı sayı olarak yazın.' };
  if (first < 1 || last > total) return { ok: false, mesaj: `Sayfalar 1 ile ${NUMBER.format(total)} arasında olmalı.` };
  if (first > last) return { ok: false, mesaj: 'İlk sayfa son sayfadan sonra olamaz.' };
  return { ok: true, sayfa: [first, last] };
}

/** Seçilen aralıktaki sayfa durumlarının özeti; okunabilir sayfa yoksa kapsam uygulanamaz. */
export function pdfRangeSummary(preview, range) {
  const pages = range ? preview.sayfalar.slice(range[0] - 1, range[1]) : preview.sayfalar;
  const count = (state) => pages.filter((page) => page.durum === state).length;
  return { sayfa: pages.length, okundu: count('okundu'), kismi: count('kismi'), metinsiz: count('metinsiz'), okunabilir: pages.some((page) => page.durum !== 'metinsiz') };
}

/** Shift ile tıklanan sayfaya göre aralık: önceki uçtan tıklanan sayfaya (sıralı). */
export function pdfExtendRange(anchor, page) {
  return anchor <= page ? [anchor, page] : [page, anchor];
}

// ------------------------------------------------------------------ Excel hücre aralığı

/** Önizlemedeki mevcut kapsamdan düzenlenebilir hücre seçimi. */
export function xlsxSelectionFrom(preview) {
  const sheets = preview.calismaSayfalari;
  const scoped = preview.kapsam?.tur === 'hucre' ? sheets.find((sheet) => sheet.ad === preview.kapsam.sayfa) : null;
  const first = scoped ?? sheets.find((sheet) => sheet.aralik) ?? sheets[0] ?? null;
  return {
    kip: scoped ? 'aralik' : 'tum',
    sayfa: first?.ad ?? null,
    aralik: scoped ? preview.kapsam.aralik : (first?.aralik ?? '')
  };
}

/** Yazılan aralığın denetimi: biçim ve çalışma sayfasının dolu alanı (sunucu aynı kuralı yeniden uygular). */
export function xlsxRangeCheck(selection, sheet) {
  if (selection.kip === 'tum') return { ok: true, kapsam: null };
  if (!sheet) return { ok: false, mesaj: 'Bir çalışma sayfası seçin.' };
  if (!sheet.aralik) return { ok: false, mesaj: 'Bu çalışma sayfası boş; kapsam olarak seçilemez.' };
  const bounds = parseReportSourceCellRange(selection.aralik);
  if (!bounds) return { ok: false, mesaj: 'Hücre aralığını A2:H51 biçiminde yazın.' };
  const used = parseReportSourceCellRange(sheet.aralik);
  if (bounds.ilkSutun < used.ilkSutun || bounds.ilkSatir < used.ilkSatir || bounds.sonSutun > used.sonSutun || bounds.sonSatir > used.sonSatir) {
    return { ok: false, mesaj: `Aralık dolu alanın (${sheet.aralik}) içinde kalmalı.` };
  }
  const cells = sheet.satirlar.reduce((sum, row) => (row.satir < bounds.ilkSatir || row.satir > bounds.sonSatir ? sum
    : sum + row.hucreler.filter((cell) => cell.sutun >= bounds.ilkSutun && cell.sutun <= bounds.sonSutun).length), 0);
  if (!cells) return { ok: false, mesaj: 'Seçilen aralıkta dolu hücre yok.' };
  return { ok: true, kapsam: { tur: 'hucre', sayfa: sheet.ad, aralik: formatReportSourceCellRange(bounds) }, hucre: cells, bounds };
}

/** İki hücreden (tıklama sırasından bağımsız) kanonik aralık. */
export function xlsxRangeFromCells(a, b) {
  return formatReportSourceCellRange({
    ilkSutun: Math.min(a.sutun, b.sutun), ilkSatir: Math.min(a.satir, b.satir),
    sonSutun: Math.max(a.sutun, b.sutun), sonSatir: Math.max(a.satir, b.satir)
  });
}

/**
 * Önizleme ızgarası: dolu alanın sütun harfleri ve satırları. Boş hücre `null` kalır (sıfır değildir). Çok büyük
 * sayfalarda görüntülenen satır ve sütun sınırlanır; seçim yine yazılan aralıkla yapılabilir.
 */
export function xlsxGrid(sheet, limits = INSPECTOR_GRID_LIMITS) {
  const used = sheet?.aralik ? parseReportSourceCellRange(sheet.aralik) : null;
  if (!used) return { sutunlar: [], satirlar: [], kesildi: false };
  const selected = parseReportSourceCellRange(sheet.secim);
  const inColumn = (cell) => !selected || (cell.sutun >= selected.ilkSutun && cell.sutun <= selected.sonSutun);
  const firstRow = sheet.satirlar.find((row) => (!selected || (row.satir >= selected.ilkSatir && row.satir <= selected.sonSatir))
    && row.hucreler.some(inColumn));
  const firstCell = firstRow?.hucreler.find(inColumn);
  const startRow = firstRow && firstRow.satir >= used.ilkSatir + limits.satir ? firstRow.satir : used.ilkSatir;
  // İlk satırdaki uzak hücre, aynı penceredeki görünür seçimleri gizlemesin.
  const visible = sheet.satirlar.some((row) => row.satir >= startRow && row.satir < startRow + limits.satir
    && (!selected || row.satir <= selected.sonSatir && row.satir >= selected.ilkSatir)
    && row.hucreler.some((cell) => inColumn(cell) && cell.sutun < used.ilkSutun + limits.sutun));
  const firstColumn = firstCell && !visible ? firstCell.sutun : used.ilkSutun;
  const lastColumn = Math.min(used.sonSutun, firstColumn + limits.sutun - 1);
  const lastRow = Math.min(used.sonSatir, startRow + limits.satir - 1);
  const columns = [];
  for (let column = firstColumn; column <= lastColumn; column += 1) columns.push({ sutun: column, harf: reportSourceColumnLetters(column) });
  const byRow = new Map(sheet.satirlar.map((row) => [row.satir, new Map(row.hucreler.map((cell) => [cell.sutun, cell.deger]))]));
  const rows = [];
  for (let row = startRow; row <= lastRow; row += 1) {
    const cells = byRow.get(row);
    rows.push({ satir: row, hucreler: columns.map(({ sutun }) => ({ sutun, deger: cells?.get(sutun) ?? null })) });
  }
  return { sutunlar: columns, satirlar: rows, kesildi: startRow > used.ilkSatir || firstColumn > used.ilkSutun || lastColumn < used.sonSutun || lastRow < used.sonSatir };
}

// ------------------------------------------------------------------ karar

/** Önerilen kapsam isteği; `undefined` değişiklik yok, `null` tüm belge demektir. */
export function inspectionScopeRequest(preview, check) {
  if (!check.ok) return undefined;
  let requested = preview.dosyaTuru === 'pdf' ? (check.sayfa ? { tur: 'sayfa', sayfa: check.sayfa } : null) : (check.kapsam ?? null);
  // Belgenin tamamıyla aynı içeriği veren seçim kapsam sayılmaz: aralık dışında yalnızca metinsiz sayfalar kalıyorsa
  // kanıt değişmez. Sunucu da çıkarılan bölümleri karşılaştırıp aynı biçimde tüm belgeye indirger.
  if (requested?.tur === 'sayfa' && preview.sayfalar.every(({ sayfa, durum }) => durum === 'metinsiz'
    || (sayfa >= requested.sayfa[0] && sayfa <= requested.sayfa[1]))) requested = null;
  const filled = preview.dosyaTuru === 'xlsx' ? preview.calismaSayfalari.filter((sheet) => sheet.aralik) : [];
  if (requested?.tur === 'hucre' && filled.length === 1 && filled[0].ad === requested.sayfa && (filled[0].aralik === requested.aralik
    || (Number.isSafeInteger(check.hucre) && check.hucre === filled[0].satirlar.reduce((sum, row) => sum + row.hucreler.length, 0)))) requested = null;
  return reportSourceScopeKey(requested) === reportSourceScopeKey(preview.kapsam) ? undefined : requested;
}

/** Kapsam değişikliğinin sonucu: yöneticiye onaydan önce gösterilir. */
export function inspectionConsequence(preview, requested) {
  if (requested === undefined) return null;
  const target = requested === null ? 'belgenin tamamını'
    : requested.tur === 'sayfa' ? `yalnızca ${requested.sayfa[0] === requested.sayfa[1] ? `${NUMBER.format(requested.sayfa[0])}. sayfayı` : `${NUMBER.format(requested.sayfa[0])}–${NUMBER.format(requested.sayfa[1])}. sayfaları`}`
      : `yalnızca “${requested.sayfa}” çalışma sayfasındaki ${requested.aralik} aralığını`;
  return {
    baslik: requested === null ? 'Belgenin tamamı kullanılacak' : preview.kapsam ? 'Kapsam değiştirilecek' : 'Kapsam daraltılacak',
    maddeler: [
      `Belge rapora dahil edildiğinde Bilgin bu belgeden ${target} kanıt olarak kullanır${requested === null ? '.' : '; kapsam dışındaki içerik rapora girmez.'}`,
      'Bu belgeyle hazırlanmış rapor taslakları kullanılamaz olur; raporu yeniden üretmeniz gerekir.',
      'Değişiklik model çağırmaz ve belgeyi yeniden yüklemez.'
    ]
  };
}

/** Kapsam isteği sonrası yöneticiye okunacak durum iletisi. */
export function inspectionResultMessage(result) {
  if (!result.degisti) return 'Kapsam zaten bu seçimle aynı; hiçbir şey değişmedi.';
  const label = result.belge.kapsam?.etiket ?? 'Tüm belge';
  const drafts = result.gecersizTaslak > 0 ? ` ${NUMBER.format(result.gecersizTaslak)} rapor taslağı geçersiz kılındı.` : '';
  return `Kapsam güncellendi: ${label}.${drafts}`;
}
