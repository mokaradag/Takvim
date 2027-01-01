import { hasRenderableReportText, layoutHeadingsValid, parseRichTextLayoutId, richTextBlockText, richTextLayoutPositionValid, visibleReportText } from './reportRichText.js';
import {
  isSnapshotProjectRow, isTimelineMeasure, isTrendMeasure, parseIsoTimestampNanos, REPORT_SCOPE_TYPES, REPORT_TIMELINE_MEASURES, REPORT_TIMELINE_ROWS,
  REPORT_TREND_MEASURES, roundPercent, snapshotBusinessDay
} from './reportRequest.js';
import { isIsoDay } from '../isoDay.js';
import { shiftDay } from '../temporalWindow.js';
import {
  REPORT_BLOCK_CONTENT_RULES,
  REPORT_COMPOSITION_SCHEMA,
  REPORT_COMPOSITION_SCHEMA_V2,
  REPORT_SECTION_ROLE_BY_ID,
  REPORT_SERVER_BLOCKS_BY_ROLE,
  ReportCompositionError,
  buildReportComposition,
  validateReportComposition
} from './reportComposition.js';
import {
  REPORT_COMPONENT_FREE_CONTENT, REPORT_COMPONENT_LIMITS,
  REPORT_COMPONENT_MAX_PER_SECTION,
  REPORT_COMPONENT_SCHEMA,
  REPORT_CHART_SHAPES,
  ReportComponentError,
  reportChartIsPartWhole,
  isReportProjectLabel,
  nextReportComponentId,
  validateReportComponent,
  validateReportSectionComponents
} from './reportComponents.js';
import { checkComponentsWithinPresentation, ReportSectionPresentationError, resolveSectionPresentation } from './reportSectionPresentation.js';
import { REPORT_SOURCE_REF_PATTERN, reportSourceRefs } from './reportSources.js';

/**
 * Bilgin Aşama 4I-E3B/C — bileşenli rapor kompozisyonu (`4i-kompozisyon-3`; saf, istemci ve sunucuda ortak).
 *
 * Tek otorite: Stüdyo görünümü, onay özeti ve Word belgesi aynı doğrulanmış v3 kompozisyonunu tüketir. v3, v1/v2
 * bölüm ve blok yapısının aynısıdır; her blok `rapor-bileseni-1` bileşenidir (`veri` alanı) ve anlatı bölümlerinde
 * modelin önerdiği serbest bileşenler (`icerik: 'bilesen'`) anlatı bloğundan hemen sonra, sunucu bloklarından önce
 * gelir. Bölüm, rol, sıra, başlık ve kaynak kuralları v1/v2 doğrulayıcısından (çekirdek izdüşüm), bileşen kuralları
 * `validateReportSectionComponents`ten gelir; ikinci bir kural kopyası yoktur.
 *
 * Sorumluluk ayrımı:
 *   - Model bileşen türünü, sırasını, başlığını ve metnini önerir; sayıyı YALNIZCA ölçü göndergesiyle anar.
 *   - Sunucu ölçüyü yetkili Rota kanıtından çözer (değer, birim, dönem, kapsam, köken, kanıt bağı). Yalnızca iki hesap
 *     vardır: kanıt paketindeki gecikme payı ve aynı birim, dönem ve kapsamdaki iki sayımın farkı.
 *   - Geçersiz isteğe bağlı bileşen yalnızca kendi yerinde düşer; geçerli rapor korunur ve sınırlı, içeriksiz bir
 *     sorun kaydı yöneticinin açık kararını bekler. Otomatik onarım, yeniden deneme ve gizli model çağrısı yoktur.
 *   - Türkçe anlam çıkarımı yapılmaz: hiçbir karar düzenli ifade, sözcük listesi ya da metin benzerliğiyle verilmez.
 */

export const REPORT_COMPOSITION_SCHEMA_V3 = '4i-kompozisyon-3';
/** Stüdyo arayüzü bileşen sözleşmelerine yalnızca bu modül üzerinden erişir (tek giriş noktası). */
export { REPORT_COMPONENT_MAX_PER_SECTION };
// 4I-E4A düzen modülü bileşen sözleşmesine bu tek giriş noktasından erişir.
export { REPORT_COMPONENT_FREE_CONTENT, ReportComponentError, validateReportComponent } from './reportComponents.js';
export { COLUMN_ID, REPORT_COMPONENT_LIMITS } from './reportComponents.js';
export { REPORT_CHART_KINDS, REPORT_SERVER_CHART_KINDS, REPORT_CHART_SCALES, REPORT_CHART_SHAPES, REPORT_CHART_SIZES, reportChartIsPartWhole } from './reportComponents.js';
export { REPORT_DATA_COMPONENT_TYPES, sectionPresentationConflicts } from './reportSectionPresentation.js';
/** Modelin önerebileceği serbest bileşenler. Anlatı paragrafları `paragraflar` alanındadır; serbest paragraf önerilmez. */
export const REPORT_MODEL_COMPONENT_TYPES = Object.freeze(['alt_baslik', 'madde_listesi', 'numarali_liste', 'tablo', 'gosterge_karti', 'grafik', 'vurgu_kutusu']);
/** Tipli ölçü taşıyabilen bileşenler. Çözülmüş ölçü varsa bileşen sunucu sahipliğinde saklanır. */
export const REPORT_DATA_COMPONENTS = Object.freeze(['tablo', 'gosterge_karti', 'grafik']);
export const REPORT_GENERATED_COMPONENT_LIMITS = Object.freeze({ perSection: 12 });

/** Kapalı yerel sorun kodları ve yöneticiye gösterilen Türkçe açıklama ile desteklenen seçenek. */
export const REPORT_COMPONENT_ISSUE_CODES = Object.freeze(['YAPI', 'GONDERGE', 'OLCU', 'PAYDA', 'VERI_YOK', 'IZIN', 'SINIR', 'PARCA', 'UYGUNLUK', 'TEKRAR']);
export const REPORT_COMPONENT_ISSUE_TEXT = Object.freeze({
  YAPI: 'Önerilen bileşen sözleşmeye uygun kurulamadı; rapora eklenmedi.',
  GONDERGE: 'Bileşen, bu bölümde kullanılamayan ya da kanıt paketinde bulunmayan bir kaynağa dayanıyordu; rapora eklenmedi.',
  OLCU: 'Bileşendeki ölçüler geçersiz ya da karşılaştırılamaz; rapora eklenmedi.',
  PAYDA: 'Oran için geçerli bir payda bulunmadığından değer hesaplanamadı; rapora eklenmedi.',
  VERI_YOK: 'Bu görselleştirme için yetkili kayıtlarda uygun veri yok; değer uydurulmadı ve bileşen rapora eklenmedi.',
  IZIN: 'Bileşen türü bu bölüm için seçilen sunum biçimlerinde yok ya da tekrar sınırını aşıyor; rapora eklenmedi.',
  SINIR: 'Bölümde önerilen bileşen sayısı sınırı aşıldı; fazla öneriler rapora eklenmedi.',
  PARCA: 'Parça–bütün grafiğinin dilimleri ya da katmanları aynı bütünün birbirini dışlayan ve bilinen parçaları değil; değer uydurulmadı ve grafik rapora eklenmedi.',
  UYGUNLUK: 'Grafik için yeterli değer veya uygun eksen yok (çizgi için en az üç ardışık dönem gerekir); grafik rapora eklenmedi.',
  TEKRAR: 'Bileşen kendi içinde veya rapordaki görsellerle aynı ölçüleri yinelediği için rapora eklenmedi.'
});
export const REPORT_COMPONENT_ISSUE_ALTERNATIVE = Object.freeze({
  VERI_YOK: 'Bölüm anlatısı korunur; veri oluştuğunda rapor yeniden üretilebilir.',
  OLCU: 'Karşılaştırmanın dayandığı ölçüleri kontrol edin.',
  PAYDA: 'Oranın dayandığı sayımları kontrol edin.',
  PARCA: 'Bütünü ve parçaların aynı kapsama ait olduğunu kontrol edin.',
  UYGUNLUK: 'Az sayıdaki değer gösterge kartında ya da anlatıda daha açık okunur.',
  TEKRAR: 'Önerinin tamamı elendi. Gerekli ölçüleri raporda kontrol edin, eksik olanları katalogdan ekleyin.'
});

export const REPORT_COMPONENT_TYPE_LABELS = Object.freeze({
  paragraf: 'Paragraf', alt_baslik: 'Alt başlık', madde_listesi: 'Madde işaretli liste', numarali_liste: 'Numaralı liste',
  tablo: 'Tablo', gosterge_karti: 'Gösterge kartı', grafik: 'Grafik', vurgu_kutusu: 'Vurgu kutusu'
});
export const REPORT_HIGHLIGHT_LABELS = Object.freeze({ tespit: 'Tespit', risk: 'Risk', karar_ihtiyaci: 'Karar ihtiyacı', bilgi: 'Bilgi' });

/**
 * Son kabul kapısı — sunucunun ilan ettiği ölçü bölüntüleri. Her bölüntü bir bütün ölçüyü ve onu birbirini dışlayarak
 * tamamlayan parçaları adlandırır. Parça kimliği ölçü adıdır; iki sayımın farkı `eksilen/cikan` biçimindedir (ör.
 * gecikmemiş açık görev = `acik/geciken`). Bölüntüler tanım gereği geçerlidir: geciken (hedef < veri günü) ve 7 gün
 * içinde terminli (veri günü ≤ hedef ≤ veri günü + 6) görevler aynı anlık açık kümeden ayrık pencerelerle sayılır,
 * diğer açık görevler (`acik_diger`) tümleyendir. Bu liste dışındaki ölçüler pasta, halka ya da yığılmış grafikte
 * birlikte gösterilmez; bir alt küme bütünüyle yan yana dilim olamaz (ör. geciken ⊂ açık).
 */
export const REPORT_MEASURE_PARTITIONS = Object.freeze([
  Object.freeze({ butun: 'acik', parcalar: Object.freeze(['geciken', 'yaklasan_7_gun', 'acik_diger']) }),
  Object.freeze({ butun: 'acik', parcalar: Object.freeze(['geciken', 'acik/geciken']) }),
  Object.freeze({ butun: 'acik', parcalar: Object.freeze(['yaklasan_7_gun', 'acik/yaklasan_7_gun']) }),
  Object.freeze({ butun: 'acik', parcalar: Object.freeze([REPORT_TREND_MEASURES.geciken, REPORT_TREND_MEASURES.gecikmeyen]) })
]);
export const MEASURE_CATALOG_LABELS = Object.freeze({
  'acik/geciken': 'Gecikmeyen açık', 'acik/yaklasan_7_gun': '7 gün içinde terminli olmayan açık',
  tamamlanan: 'Tamamlanan görev', hareket: 'Dönem hareketi', acik: 'Açık görev', geciken: 'Geciken görev',
  yaklasan_7_gun: '7 gün içinde terminli', acik_diger: 'Diğer açık görev', 'history.undatedDone': 'Tarihsiz tamamlanan',
  [REPORT_TREND_MEASURES.acik]: 'Açık görev', [REPORT_TREND_MEASURES.geciken]: 'Geciken', [REPORT_TREND_MEASURES.gecikmeyen]: 'Gecikmeyen açık',
  [REPORT_TIMELINE_MEASURES.gorev]: 'Görev', [REPORT_TIMELINE_MEASURES.kilometreTasi]: 'Kilometre taşı',
  [REPORT_TREND_MEASURES.termin]: 'Termini gelen', [REPORT_TREND_MEASURES.tamamlanan]: 'Tamamlanan'
});
const UNIT_SUFFIX = Object.freeze({ adet: '', yuzde: '', gun: ' gün', is_gunu: ' iş günü', saat: ' saat' });

const SECTION_KEYS = ['kimlik', 'rol', 'baslik', 'sira', 'zorunlu', 'sahip', 'kaynaklar', 'bloklar', 'amac', 'kaynak_izni'];
const BLOCK_KEYS = ['kimlik', 'tur', 'sira', 'sahip', 'icerik', 'kaynaklar', 'veri'];
// 4I-E4A: yönetici düzeni olan bölümde serbest bileşen, anlatının kaç paragrafından sonra geldiğini taşır.
const PLACED_BLOCK_KEYS = [...BLOCK_KEYS, 'konum'];
const MAX_PLACEMENT = 40;
const ROTA_REF = /^[EF][1-9]\d{0,14}$/u;
const INTEGER = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 0 });
const DECIMAL = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 });

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
}

function exactKeys(value, keys, path) {
  if (!isPlainObject(value) || Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) {
    throw new ReportCompositionError('ALAN', path);
  }
}

// ------------------------------------------------------------------ B1: plan uzantısı

/**
 * Yazım planının bileşen uzantısı: her anlatı bölümünde modelin önerebileceği türler ve en çok sayıları. Tercih yoksa
 * genel görsel sunuma uygun bütün türler (varsayılan), özelleştirilmiş yapıda yöneticinin bölüm tercihi geçerlidir.
 * Sabit blokların payı ayrılır; kapasitesi kalmayan tür listelenmez. İzin, üretim zorunluluğu değildir.
 *
 * @param {object} plan - Yazım planı (`bolumler`).
 * @param {{ gorseller: string, bolumler: ReadonlyArray<object>|null }} preferences - Yapılandırmanın `sunum.bilesenler` değeri ve genel görsel sunum.
 * @returns {object} Dondurulmuş `{ gorseller, bolumler: [{ bolum, kaynak, izinli: [{ tur, en_cok }] }] }`.
 */
export function buildReportComponentPlan(plan, { gorseller, bolumler = null }) {
  const resolved = resolveSectionPresentation(bolumler?.length ? bolumler : null, {
    structure: { bolumler: plan.bolumler.map((section) => ({ kimlik: section.kimlik })) }, gorseller
  });
  return Object.freeze({
    gorseller,
    bolumler: Object.freeze(resolved.map((entry) => {
      const allowed = entry.izinli.filter((choice) => REPORT_MODEL_COMPONENT_TYPES.includes(choice.tur))
        .map((choice) => Object.freeze({ tur: choice.tur, en_cok: reportComponentCapacity(entry.bolum, choice.tur, choice.en_cok) }))
        .filter((choice) => choice.en_cok > 0);
      const izinli = allowed.length === 1 && allowed[0].tur === 'alt_baslik' ? [] : allowed;
      return Object.freeze({ bolum: entry.bolum, kaynak: entry.kaynak, izinli: Object.freeze(izinli) });
    }))
  });
}

/** Kompozisyon doğrulamasının izin bağlamı: plan uzantısındaki bölüm izinleri (sabit bloklar ayrıca sayılmaz). */
export function reportComponentPresentation(componentPlan) {
  return componentPlan ? componentPlan.bolumler.map((entry) => ({ bolum: entry.bolum, izinli: entry.izinli, zorunlu: ['paragraf'] })) : null;
}

// ------------------------------------------------------------------ B2: sayısal çözüm

/** Kanıt paketinden ölçü dizini; yalnızca kimlikli Rota kanıtları (E…) ve sunucu türetimleri (F…). */
export function reportMeasureIndex(evidencePackage) {
  const items = [...(evidencePackage?.kanitlar ?? []), ...(evidencePackage?.turetilmis ?? [])];
  return new Map(items.filter((item) => typeof item?.id === 'string' && ROTA_REF.test(item.id)).map((item) => [item.id, item]));
}

/**
 * Kısmi değer, yöneticinin yetkili olduğu görünür görevleri yansıtır. Bilinmeyen değer eksik kalır.
 */
export function countMeasure(ref, index, evidencePackage) {
  const item = index.get(ref);
  if (!item) return { kod: 'GONDERGE' };
  if (item.tur !== 'olcu') return { kod: 'OLCU' };
  const instant = item.veri_ani ?? evidencePackage?.veri_ani;
  const day = item.donem ? null : snapshotBusinessDay(instant);
  const { baslangic, bitis } = item.donem ?? { baslangic: day, bitis: day };
  if (!isIsoDay(baslangic) || !isIsoDay(bitis) || baslangic > bitis) return { kod: 'OLCU' };
  const codes = item.kapsam === undefined ? [] : item.kapsam;
  if (!Array.isArray(codes) || !Array.from(codes).every(isReportProjectLabel) || new Set(codes).size !== codes.length) return { kod: 'OLCU' };
  const scope = evidencePackage?.istek?.kapsam;
  if (scope && !REPORT_SCOPE_TYPES.includes(scope.tur)) return { kod: 'OLCU' };
  const fields = SCOPE_FIELDS.filter((field) => item[field] != null);
  if (fields.length > 1 || (!codes.length && !fields.length)) return { kod: 'OLCU' };
  if (fields.length && (typeof item[fields[0]] !== 'string' || !item[fields[0]].trim()
    || (scope && fields[0] !== (scope.tur === 'kisi' ? 'sorumlu' : scope.tur)))) return { kod: 'OLCU' };
  if (['proje', 'projeler'].includes(scope?.tur)
    && (!Array.isArray(scope.kimlikler) || !(codes.length === 1 ? scope.kimlikler.includes(codes[0]) : sameCodes(codes, scope.kimlikler)))) return { kod: 'OLCU' };
  const [project] = codes;
  const donem = { baslangic, bitis };
  // Tek görünür proje ekip toplamını proje geneline genişletmez. Kırılımı sabit Word tablosuyla aynı kayıttan seç.
  const projectRow = !fields.length || (codes.length === 1 && item.olcu === 'tamamlanan' && evidencePackage?.istek?.donem
    && scope?.kimlikler && periodCompletions(evidencePackage).projects.includes(item))
    // Son kabul kapısı: anlık ölçünün proje kırılımı (aynı ad ve niteleyicilerle bir kapsam toplamı bulunur).
    || isSnapshotProjectRow(item, evidencePackage);
  const kapsam = codes.length === 1 && projectRow ? { tur: 'proje', kimlik: project } : { tur: 'rapor' };
  const known = Number.isSafeInteger(item.deger) && item.deger >= 0 && (item.tamlik === 'complete' || item.tamlik === 'partial');
  const olcu = known ? { tur: 'deger', deger: item.deger, birim: isTimelineMeasure(item.olcu) ? 'gun' : 'adet', donem, kapsam, kaynak: 'rota', kanitlar: [ref] } : { tur: 'bos' };
  return { olcu, donem, kapsam, item, instant: item.donem ? null : parseIsoTimestampNanos(instant) };
}

export const SCOPE_FIELDS = Object.freeze(['sorumlu', 'ekip', 'birim', 'mudurluk', 'direktorluk', 'genel_mudurluk']);

export function sameCodes(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b)) return a == null && b == null;
  const codes = new Set(a);
  return a.length === b.length && codes.size === a.length && new Set(b).size === b.length && b.every((code) => codes.has(code));
}

function sameCoverage(a, b) {
  return a.tamlik === b.tamlik && (a.kayit_kapsami ?? a.tamlik) === (b.kayit_kapsami ?? b.tamlik);
}

export function sameScope(a, b) {
  return sameCodes(a.kapsam, b.kapsam) && SCOPE_FIELDS.every((field) => a[field] === b[field]);
}

/** Dönem toplamı ve proje kırılımı, ölçü sırasından bağımsız olarak kapsam niteleyicilerinden ayrılır. */
export function periodCompletions(pkg) {
  const isCount = (value) => Number.isSafeInteger(value) && value >= 0;
  const { donem, kapsam: { tur, kimlikler } } = pkg.istek;
  const atPeriod = (item) => item?.tur === 'olcu' && item.donem?.baslangic === donem.baslangic
    && item.donem?.bitis === donem.bitis;
  const items = pkg.kanitlar.filter((item) => atPeriod(item) && item.olcu === 'tamamlanan');
  const scopeField = tur === 'kisi' ? 'sorumlu' : tur;
  const explicitProjects = ['proje', 'projeler'].includes(tur);
  const exclusivelyScoped = (item) => SCOPE_FIELDS.every((field) => (
    (field === scopeField && !explicitProjects) || item[field] == null
  ));
  const activities = pkg.kanitlar.filter((item) => atPeriod(item) && item.olcu === 'hareket'
    && item.kaynak === 'rota_activity_search' && exclusivelyScoped(item)
    && (explicitProjects ? sameCodes(item.kapsam, kimlikler) : (typeof item[scopeField] === 'string' && Boolean(item[scopeField].trim()))));
  const aggregateScope = activities.length === 1 ? activities[0] : null;
  const scopeName = aggregateScope?.[scopeField] ?? items.find((item) => exclusivelyScoped(item)
    && item[scopeField] === kimlikler[0])?.[scopeField] ?? null;
  const scoped = items.filter((item) => exclusivelyScoped(item)
    && (explicitProjects || (scopeName !== null && item[scopeField] === scopeName)));
  const totals = scoped.filter((item) => {
    if (explicitProjects) return sameCodes(item.kapsam, kimlikler);
    if (tur === 'kisi') return item.kapsam == null;
    return item.kapsam?.length !== 1 || (aggregateScope ? sameScope(item, aggregateScope) : scoped.length === 1);
  });
  // Toplam ile aynı kapsama sahip tek proje satırı bulunabilir. Kurucu, dönem toplamı ve hareket
  // ölçüsüne ardışık kimlikler verir; paket yeniden sıralansa da çekirdek çift ayırt edilebilir.
  const aggregateId = aggregateScope && `E${Number(aggregateScope.id.slice(1)) - 1}`;
  const total = totals.length === 1 ? totals[0] : totals.find((item) => item.id === aggregateId && sameScope(item, aggregateScope)) ?? null;
  const rows = scoped.filter((item) => total ? item !== total : !totals.includes(item))
    .filter((item) => Array.isArray(item.kapsam) && item.kapsam.length === 1 && typeof item.kapsam[0] === 'string'
      && (!explicitProjects || kimlikler.includes(item.kapsam[0])));
  const codes = rows.map((item) => item.kapsam[0]);
  const projects = new Set(codes).size === codes.length ? rows.filter((item) => isCount(item.deger)) : [];
  return { total: isCount(total?.deger) ? total : null, projects, scopeName };
}

function comparable(left, right) {
  return left.donem.baslangic === right.donem.baslangic && left.donem.bitis === right.donem.bitis
    && left.instant === right.instant && left.kapsam.tur === right.kapsam.tur && sameScope(left.item, right.item);
}

function delayShare(finding, index, evidencePackage) {
  const inputs = finding.girdiler;
  if (!Array.isArray(inputs) || inputs.length !== 2) return { kod: 'OLCU' };
  const [overdue, open] = inputs.map((ref) => countMeasure(ref, index, evidencePackage));
  if (overdue.kod || open.kod) return { kod: overdue.kod ?? open.kod };
  if (overdue.item.olcu !== 'geciken' || open.item.olcu !== 'acik' || !comparable(overdue, open)
    || overdue.instant === null) return { kod: 'OLCU' };
  if (overdue.olcu.tur === 'bos' || open.olcu.tur === 'bos') return { olcu: { tur: 'bos' } };
  if (open.olcu.deger === 0 || [overdue, open].some(({ item }) => item.tamlik !== 'complete'
    || (item.kayit_kapsami ?? item.tamlik) !== 'complete')) return { kod: 'PAYDA' };
  const share = finding.deger?.oran_yuzde;
  if (share == null) return { olcu: { tur: 'bos' } };
  if (overdue.olcu.deger > open.olcu.deger || share !== roundPercent(overdue.olcu.deger, open.olcu.deger)
    || (finding.deger.geciken != null && finding.deger.geciken !== overdue.olcu.deger)
    || (finding.deger.acik != null && finding.deger.acik !== open.olcu.deger)) return { kod: 'OLCU' };
  return { olcu: { ...open.olcu, deger: share, birim: 'yuzde', kanitlar: [finding.id, ...inputs] } };
}

/** Model ölçü önerisini yetkili sayım, gecikme payı, karşılaştırılabilir iki sayımın farkı ya da boş değere çevirir. */
export function resolveReportMeasure(cell, index, evidencePackage) {
  if (!isPlainObject(cell)) return { kod: 'YAPI' };
  if (cell.tur === 'bos') return Object.keys(cell).length === 1 ? { olcu: { tur: 'bos' } } : { kod: 'YAPI' };
  if (cell.tur === 'gonderge') {
    if (Object.keys(cell).length !== 2 || typeof cell.gonderge !== 'string' || !ROTA_REF.test(cell.gonderge)) return { kod: 'GONDERGE' };
    const item = index.get(cell.gonderge);
    if (item?.tur === 'gecikme_payi') return delayShare(item, index, evidencePackage);
    const resolved = countMeasure(cell.gonderge, index, evidencePackage);
    return resolved.kod ? { kod: resolved.kod } : { olcu: resolved.olcu };
  }
  const pair = cell.tur === 'oran' ? ['pay', 'payda'] : cell.tur === 'fark' ? ['eksilen', 'cikan'] : null;
  if (!pair || Object.keys(cell).length !== 3 || pair.some((key) => typeof cell[key] !== 'string' || !ROTA_REF.test(cell[key]))) return { kod: 'YAPI' };
  const [first, second] = pair.map((key) => cell[key]);
  if (first === second) return { kod: 'OLCU' };
  const left = countMeasure(first, index, evidencePackage);
  const right = countMeasure(second, index, evidencePackage);
  if (left.kod || right.kod) return { kod: left.kod ?? right.kod };
  if (!comparable(left, right)) return { kod: 'OLCU' };
  if (cell.tur === 'oran') {
    if (left.item.olcu !== 'geciken' || right.item.olcu !== 'acik') return { kod: 'OLCU' };
    const finding = evidencePackage?.turetilmis?.find((item) => item.tur === 'gecikme_payi'
      && item.girdiler?.length === 2 && item.girdiler[0] === first && item.girdiler[1] === second);
    return finding ? delayShare(finding, index, evidencePackage) : { kod: 'PAYDA' };
  }
  const a = left.item;
  const b = right.item;
  if (!sameCoverage(a, b)
    || (a.olcu !== b.olcu && !(a.olcu === 'acik' && ['geciken', 'yaklasan_7_gun'].includes(b.olcu)))) return { kod: 'OLCU' };
  if (left.olcu.tur === 'bos' || right.olcu.tur === 'bos') return { olcu: { tur: 'bos' } };
  const difference = left.olcu.deger - right.olcu.deger;
  if (difference < 0) return { kod: 'OLCU' };
  return { olcu: { ...left.olcu, deger: difference, kanitlar: [first, second] } };
}

/** Ölçünün Türkçe gösterimi (Stüdyo ve Word aynı işlevi kullanır). Eksik değer "Veri yok"tur, sıfır yazılmaz. */
export function formatReportMeasure(cell, parts) {
  if (!cell || cell.tur !== 'deger') return 'Veri yok';
  if (cell.birim === 'yuzde' && parts) return formatReportShare({ pay: displayPercent(parts.pay, parts.payda), deger: parts.pay, toplam: parts.payda });
  if (cell.birim === 'yuzde') return `%${DECIMAL.format(cell.deger)}`;
  const number = cell.birim === 'adet' ? INTEGER.format(cell.deger) : DECIMAL.format(cell.deger);
  return `${number}${UNIT_SUFFIX[cell.birim] ?? ''}`;
}

const MONTH_ABBREVIATIONS = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];

function formatDay(isoDay) {
  const [year, month, day] = isoDay.slice(0, 10).split('-').map(Number);
  return `${day} ${MONTHS[month - 1]} ${year}`;
}

/** Kısa gün etiketi: "14 Oca". */
export function formatShortReportDay(isoDay) {
  return `${Number(isoDay.slice(8, 10))} ${MONTH_ABBREVIATIONS[Number(isoDay.slice(5, 7)) - 1]}`;
}

/** ISO gününün ertesi gün (UTC takvimi); geçersiz girdide `null`. */
function nextIsoDay(day) {
  if (typeof day !== 'string' || !isIsoDay(day)) return null;
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

/** Ölçünün dönemi: tek gün ya da Türkçe aralık ("2–8 Kasım 2026"). Eksik değerde boş metin. */
export function formatReportMeasurePeriod(cell) {
  if (cell?.tur !== 'deger') return '';
  return formatPeriod(cell.donem);
}

function formatPeriod({ baslangic, bitis }) {
  if (baslangic === bitis) return formatDay(baslangic);
  const [y1, m1, d1] = baslangic.split('-').map(Number);
  const [y2, m2, d2] = bitis.split('-').map(Number);
  if (y1 === y2 && m1 === m2) return `${d1}–${d2} ${MONTHS[m2 - 1]} ${y2}`;
  if (y1 === y2) return `${d1} ${MONTHS[m1 - 1]} – ${d2} ${MONTHS[m2 - 1]} ${y2}`;
  return `${formatDay(baslangic)} – ${formatDay(bitis)}`;
}

/** Kaynak ve Yöntem Notu'nun zaten bildirdiği ölçüm dönemleri: rapor dönemi ve veri anının günü. */
function statedMeasurePeriods(report) {
  if (!report) return new Set();
  const day = snapshotBusinessDay(report.veri_ani);
  return new Set([formatPeriod(report.donem), ...(day ? [formatDay(day)] : [])]);
}

/**
 * Gösterge kartının alt notu: dönem ve (varsa) proje kapsamı; eksik değerde sabit açıklama. `report` verilirse raporun
 * dönemi ve veri anı yinelenmez, yalnızca farklı dönem yazılır. Stüdyo ve Word ortaktır.
 */
export function reportMeasureNote(cell, report = null) {
  if (cell?.tur !== 'deger') return 'Yetkili kayıtlarda değer yok';
  const period = formatReportMeasurePeriod(cell);
  return [statedMeasurePeriods(report).has(period) ? '' : period, cell.kapsam?.tur === 'proje' ? cell.kapsam.kimlik : ''].filter(Boolean).join(' · ');
}

export function formatReportShare({ pay, deger, toplam }) {
  if (pay === null) return 'pay hesaplanmadı';
  if (pay === 100 && deger < toplam) return '%99,9’dan fazla';
  return pay === 0 && deger > 0 ? '%0,1’den az' : `%${DECIMAL.format(pay)}`;
}

/** %100 yığında kategorinin toplamı adının yanında yazılır; çubuklar aynı boyda olduğundan büyüklük ancak buradan okunur. */
export function reportCategoryAxisLabel(etiket, category) {
  return category.toplam === null ? etiket : `${etiket} (${INTEGER.format(category.toplam)})`;
}
export const REPORT_SHARE_SCALE_NOTE = 'Her çubuk kendi toplamının yüzdesidir; etiketler görev sayısı, parantez içi toplamdır.';

/** Grafiğin erişilebilir metin açıklaması (Word `descr` ve Stüdyo `aria-label` aynıdır). */
export function reportChartDescription(chart, partialRefs, valueOf) {
  const label = ({ olcu, etiket }) => olcu.kapsam?.kimlik && olcu.kapsam.kimlik !== etiket ? `${etiket} (${olcu.kapsam.kimlik})` : etiket;
  if (REPORT_CHART_SHAPES[chart.cizim]?.cizelge) {
    return `${chart.baslik}: ${chart.seriler[0].noktalar.map((point) => `${label(point)}${point.kilometreTasi ? ', kilometre taşı' : ''} ${formatDay(point.olcu.donem.bitis)} (${formatReportMeasure(point.olcu)})`).join('; ')}`;
  }
  const base = `${chart.baslik}: ${chart.seriler.map((entry) => `${entry.ad} — ${entry.noktalar.map((point) => `${label(point)} ${formatReportMeasure(point.olcu, reportShareParts(point.olcu, valueOf))}`).join(', ')}`).join('; ')}`;
  const shares = reportChartShares(chart, partialRefs);
  if (!shares) return base;
  // Parça–bütün grafiğinde toplam ve paylar da metin olarak verilir; ekran okuyucu görsel oranı tahmin etmek zorunda kalmaz.
  const shape = REPORT_CHART_SHAPES[chart.cizim];
  const percent = shape.dilim || shape.yigin === 'yuzde';
  const detail = shares.map((category) => `${REPORT_CHART_SHAPES[chart.cizim].dilim ? 'Toplam' : `${category.etiket} ${percent ? 'toplamı' : 'gösterilen ara toplamı'}`} ${category.toplam === null ? 'Veri yok' : INTEGER.format(category.toplam)}${percent && category.toplam && category.parcalar.every((part) => part.pay !== null)
    ? ` (${category.parcalar.map((part) => `${part.ad} ${formatReportShare(part)}`).join(', ')})` : ''}`);
  const note = percent && shares.some((category) => category.sapma) ? ' Yuvarlama nedeniyle toplam %100’den sapabilir.' : '';
  return `${base}. ${detail.join('; ')}.${note}`;
}

/** Grafik türlerinin Türkçe adları (Stüdyo, dönüşüm seçenekleri ve kayıtlar ortaktır). */
export const REPORT_CHART_KIND_LABELS = Object.freeze({
  cubuk: 'Sütun grafik', yatay_cubuk: 'Yatay çubuk grafik', cizgi: 'Çizgi grafik', pasta: 'Pasta grafik', halka: 'Halka grafik',
  yigilmis_cubuk: 'Yığılmış sütun grafik', yigilmis_yatay_cubuk: 'Yığılmış yatay çubuk grafik',
  yuzde_yigilmis_cubuk: '%100 yığılmış sütun grafik', yuzde_yigilmis_yatay_cubuk: '%100 yığılmış yatay çubuk grafik',
  yigilmis_alan: 'Yığılmış alan grafiği', zaman_cizelgesi: 'Zaman çizelgesi'
});
export const REPORT_CHART_SIZE_LABELS = Object.freeze({ otomatik: 'Otomatik', kompakt: 'Kompakt', standart: 'Standart', tam: 'Tam genişlik' });
const CHART_SIZE_WIDTH = Object.freeze({ kompakt: 0.55, standart: 0.75, tam: 1 });

/** Metin alanının genişliği (EMU). */
export const REPORT_TEXT_WIDTH_EMU = 5731510;
/** Yan yana iki grafikten birinin metin genişliğine oranı. */
export const REPORT_CHART_HALF_WIDTH = 0.485;
// Yükseklikler EMU'dur. `cerceve` eksen, gösterge ve kenar payıdır; satır payı 8,5 puntoluk etiketin çubuğa sığdığı en küçük değerdir.
const CHART_HEIGHTS = Object.freeze({
  uyarlanir: Object.freeze({ zaman: 1850000, yarim: 1700000, dikey: 1900000, dilim: 1700000, cerceve: 570000, satir: 300000, cizelge: 205000 }),
  kompakt: Object.freeze({ zaman: 1650000, yarim: 1550000, dikey: 1650000, dilim: 1450000, cerceve: 540000, satir: 270000, cizelge: 180000 })
});
/** Yatay grafiğin en çok yüksekliği (20 cm): başlığı ve notlarıyla birlikte A4 sayfanın metin alanına sığar. */
const CHART_MAX_HEIGHT = 7200000;
/** Yatay grafikte çubuklara kalan yükseklik (EMU). */
export function reportChartRowsHeight(chart, height) {
  const heights = CHART_HEIGHTS[chart.yerlesim?.olcu];
  return heights && !chart.boyut ? height - heights.cerceve : height * 0.65;
}

/**
 * Parça–bütün grafiğinin belirlenimci payları: her kategori için toplam ve her parçanın yüzdesi (bir ondalık, gecikme
 * payıyla aynı standart yuvarlama). Toplamı sıfır ya da bilinmeyen kategoride pay hesaplanmaz (`null`). Değerler
 * değiştirilmez ve yeniden ölçeklenmez; yuvarlanmış payların toplamı %100'den sapıyorsa `sapma` bunu bildirir ve
 * gösterimde açıkça yazılır. Diğer grafiklerde `null` döner.
 */
export function reportChartShares(chart, partialRefs) {
  const shape = REPORT_CHART_SHAPES[chart?.cizim];
  if (!shape || (!shape.dilim && !shape.yigin)) return null;
  const value = (cell) => (cell?.tur === 'deger' ? cell.deger : null);
  const categories = shape.dilim
    ? [{ etiket: chart.seriler[0].ad, parcalar: chart.seriler[0].noktalar.map((point) => ({ ad: point.etiket, deger: value(point.olcu) })) }]
    : chart.seriler[0].noktalar.map((point, j) => ({ etiket: point.etiket, parcalar: chart.seriler.map((series) => ({ ad: series.ad, deger: value(series.noktalar[j].olcu) })) }));
  return categories.map(({ etiket, parcalar }, j) => {
    const partial = partialRefs?.size && chart.seriler.some((series) => series.noktalar.some((point, i) =>
      (shape.dilim || i === j) && point.olcu.kanitlar?.some((ref) => partialRefs.has(ref))));
    const toplam = parcalar.every((part) => part.deger !== null) ? parcalar.reduce((sum, part) => sum + part.deger, 0) : null;
    const paylar = parcalar.map((part) => (toplam && !partial ? displayPercent(part.deger, toplam) : null));
    const rounded = paylar.every((share) => share !== null) ? Math.round(paylar.reduce((sum, share) => sum + share, 0) * 10) / 10 : null;
    return Object.freeze({ etiket, toplam, parcalar: Object.freeze(parcalar.map((part, i) => Object.freeze({ ...part, toplam, pay: paylar[i] }))), sapma: rounded !== null && rounded !== 100 });
  });
}

/**
 * Grafik yerleşimi (Stüdyo ve Word ortak): yönetici boyut seçmediyse ("Otomatik") boyut tür, kategori ve seri sayısı ile
 * etiket uzunluğundan belirlenimci olarak seçilir. Seyrek grafik kompakt ve ortalanmış, yoğun grafik tam genişliktedir.
 * `genislik` metin genişliğine oranıdır, `yukseklik` EMU'dur. `chart.yerlesim`, belgenin grafik ölçüsünü ve grafiğin yan
 * yana dizilip dizilmediğini taşır; yoksa olağan ölçü geçerlidir.
 */
export function reportChartLayout(chart) {
  const shape = REPORT_CHART_SHAPES[chart.cizim] ?? REPORT_CHART_SHAPES.cubuk;
  const points = chart.seriler[0]?.noktalar.length ?? 0;
  const series = chart.seriler.length;
  const longest = Math.max(0, ...chart.seriler[0].noktalar.map((point) => Array.from(point.etiket).length), ...chart.seriler.map((entry) => Array.from(entry.ad).length));
  let automatic;
  // Dilimli grafikte ad, sayı ve pay göstergede tek satıra sığar.
  if (shape.dilim) automatic = 'standart';
  else if (shape.yon === 'yatay') automatic = longest > 24 || (shape.yigin ? points : points * series) > 8 ? 'tam' : 'standart';
  else {
    const marks = shape.yigin || shape.zaman ? points : points * series;
    automatic = marks <= 3 && longest <= 18 ? 'kompakt' : marks <= 6 ? 'standart' : 'tam';
  }
  const { olcu, yarim = false } = chart.yerlesim ?? {};
  const heights = chart.boyut ? null : CHART_HEIGHTS[olcu];
  const rows = shape.yigin || shape.cizelge ? points : points * Math.max(1, series);
  if (heights) {
    if (shape.cizelge) automatic = 'tam';
    // Az serili zaman grafiği bütün satırı kaplamaz; satırları uzun adlı yatay grafik genişliğini korur.
    else if (shape.zaman) automatic = olcu === 'kompakt' ? 'kompakt' : 'standart';
    else if (olcu === 'kompakt' && !shape.dilim && automatic === 'tam') automatic = 'standart';
  }
  const boyut = REPORT_CHART_SIZE_LABELS[chart.boyut] && chart.boyut !== 'otomatik' ? chart.boyut : automatic;
  const genislik = heights && yarim ? REPORT_CHART_HALF_WIDTH : CHART_SIZE_WIDTH[boyut];
  let yukseklik;
  if (heights) {
    if (shape.dilim) yukseklik = heights.dilim;
    else if (shape.cizelge) yukseklik = 380000 + points * heights.cizelge;
    else if (shape.yon === 'yatay') yukseklik = Math.min(CHART_MAX_HEIGHT, heights.cerceve + rows * (shape.yigin ? heights.satir : Math.round(heights.satir * 0.8)));
    else yukseklik = shape.zaman ? (yarim ? heights.yarim : heights.zaman) : (yarim ? heights.yarim : heights.dikey);
  } else if (shape.dilim) yukseklik = Math.min(2880000, Math.max(2160000, Math.round(Math.round(REPORT_TEXT_WIDTH_EMU * genislik) * 0.5)));
  else if (shape.yon === 'yatay') yukseklik = Math.min(4320000, Math.max(1764000, 600000 + rows * 230000 + (shape.yigin ? 300000 : 0)));
  else yukseklik = boyut === 'kompakt' ? 2160000 : shape.zaman ? 2340000 : 2520000;
  return Object.freeze({ boyut, otomatik: !chart.boyut, genislik, yukseklik: (heights && chart.yerlesim.yukseklik) || yukseklik });
}

/** Grafik yarım genişlikte okunur mu? Halka göstergesini, çizelge görev adlarını yan yana sığdıramaz. */
function fitsHalfWidth(chart) {
  const shape = REPORT_CHART_SHAPES[chart.cizim];
  if (chart.boyut || shape.dilim || shape.cizelge) return false;
  const length = (label) => Array.from(label).length;
  const points = chart.seriler[0].noktalar;
  if (chart.seriler.reduce((sum, { ad }) => sum + length(ad) + 4, 0) > 44) return false;
  if (shape.zaman) return true;
  const longest = Math.max(...points.map(({ etiket }) => length(etiket)));
  return shape.yon === 'yatay' ? points.length * (shape.yigin ? 1 : chart.seriler.length) <= 6 && longest <= 14
    : points.length * (shape.yigin ? 1 : chart.seriler.length) <= 8 && longest <= 9;
}

/**
 * Bileşenlerin satırları (Stüdyo ve Word ortak): art arda gelen, anlatıda aynı yerde duran ve yarım genişlikte okunan iki
 * grafik yan yana ve eşit yükseklikte dizilir; ötekiler kendi satırındadır. Her öğe bileşeni ve grafiğe verilecek
 * `yerlesim` bilgisini taşır. `present(component)` grafiğin çizilen verisini verir.
 */
export function reportComponentRows(components, olcu, present = (component) => component.veri) {
  const scaled = Boolean(CHART_HEIGHTS[olcu]);
  const rows = [];
  for (const bilesen of components) {
    const chart = scaled && bilesen.tur === 'grafik' ? present(bilesen) : null;
    const half = chart && fitsHalfWidth(chart) ? chart : null;
    const [first] = rows.at(-1) ?? [];
    if (half && first?.half && rows.at(-1).length === 1 && first.bilesen.konum === bilesen.konum) {
      const yerlesim = { olcu, yarim: true };
      yerlesim.yukseklik = Math.max(...[first.half, half].map((item) => reportChartLayout({ ...item, yerlesim }).yukseklik));
      first.yerlesim = yerlesim;
      rows.at(-1).push({ bilesen, yerlesim });
    } else rows.push([{ bilesen, yerlesim: chart ? { olcu } : null, half }]);
  }
  return rows.map((row) => row.map(({ bilesen, yerlesim }) => ({ bilesen, yerlesim })));
}

/** Zaman çizelgesinin ekseni: veri anından başlar, birkaç gün ya da haftalık adımlarla son hedef tarihini aşar. */
export function reportTimelineAxis(chart) {
  const points = chart.seriler[0].noktalar;
  const longest = Math.max(1, ...points.map(({ olcu }) => olcu.deger ?? 0));
  const adim = longest <= 10 ? 2 : 7;
  const baslangic = points.find(({ olcu }) => olcu.tur === 'deger')?.olcu.donem.baslangic;
  const en_fazla = Math.ceil((longest * 1.08) / adim) * adim;
  const gunler = Array.from({ length: baslangic ? en_fazla / adim + 1 : 0 }, (_, i) => Object.freeze({ konum: i * adim, etiket: formatShortReportDay(shiftDay(baslangic, i * adim)) }));
  return Object.freeze({ baslangic, adim, en_fazla, gunler: Object.freeze(gunler) });
}

/**
 * Çizgi grafikte ara değerler eksenden okunur; noktanın üstüne kısa çizgide her değer, uzun çizgide yalnızca ilk ve son
 * değer yazılır (Stüdyo ve Word ortak).
 */
export function reportLinePointLabelled(chart, index) {
  const count = chart.seriler[0].noktalar.length;
  return count <= 4 || index === 0 || index === count - 1;
}

/** Zaman grafiğinin değer ekseni (Stüdyo ve Word ortak): sıfırdan başlar, 1-2-5 katlarıyla ilerler, en çok beş aralıktır. */
export function reportValueAxis(chart) {
  const columns = chart.seriler[0].noktalar.map((_, j) => chart.seriler.map((series) => series.noktalar[j].olcu.deger ?? 0));
  const max = Math.max(1, ...columns.map((values) => (REPORT_CHART_SHAPES[chart.cizim].yigin ? values.reduce((sum, value) => sum + value, 0) : Math.max(...values))));
  const magnitude = 10 ** Math.floor(Math.log10(max / 5));
  const adim = Math.max(1, magnitude * [1, 2, 5, 10].find((factor) => factor * magnitude * 5 >= max));
  // En yüksek noktanın etiketine yer kalır; yüzde ekseni yüzü aşmaz.
  const top = Math.ceil(max * (chart.cizim === 'cizgi' ? 1.1 : 1) / adim) * adim;
  return Object.freeze({ adim, en_fazla: chart.birim === 'yuzde' && max <= 100 ? Math.min(top, 100) : top, baslik: AXIS_TITLES[chart.birim] ?? null });
}
const AXIS_TITLES = Object.freeze({ adet: 'Görev sayısı', yuzde: 'Yüzde', gun: 'Gün', is_gunu: 'İş günü', saat: 'Saat' });

/** Zaman ekseninin kısa etiketleri: gün sonu ve birikimli değerlerde yalnızca gün ve ay yazılır; yıl üst bilgidedir. */
export function reportTimeAxisLabels(chart) {
  const points = chart.seriler[0].noktalar;
  const labels = points.map(({ etiket }) => etiket);
  if (!points.every(({ etiket, olcu }) => etiket === formatReportMeasurePeriod(olcu))) return labels;
  const periods = points.map(({ olcu }) => olcu.donem);
  if (!periods.every(({ baslangic, bitis }) => baslangic === bitis) && !periods.every(({ baslangic }) => baslangic === periods[0].baslangic)) return labels;
  // Alçak grafikte ay adı yalnızca ilk günde ve ay değişince yazılır; etiketler iki satıra kırılmaz ve eğilmez.
  if (chart.yerlesim) return periods.map(({ bitis }, i) => (bitis.slice(0, 7) === periods[i - 1]?.bitis.slice(0, 7) ? `${Number(bitis.slice(8))}` : formatShortReportDay(bitis)));
  const sameYear = periods.every(({ bitis }) => bitis.slice(0, 4) === periods[0].bitis.slice(0, 4));
  return periods.map(({ bitis }) => (sameYear ? `${Number(bitis.slice(8))} ${MONTHS[Number(bitis.slice(5, 7)) - 1]}` : formatDay(bitis)));
}

// Koordinatlar etiket merkezidir. Yalnızca görünür etiketler sonraki noktaların alanını kaplar.
export function reserveLineLabel(visible, box) {
  if (visible.some((other) => Math.abs(box.x - other.x) * 2 < box.width + other.width
    && Math.abs(box.y - other.y) * 2 < box.height + other.height)) return false;
  visible.push(box);
  return true;
}

/**
 * Son kabul kapısı — grafik uygunluğu (model önerisi, dönüşüm ve ölçüden bileşen kurma ortaktır): az veri için büyük
 * grafik yerine kart ya da düzyazı kullanılır. Çizgi en az üç ardışık dönem (yalnızca zaman ekseni), pasta ve halka en az üç pozitif dilim, yığılmış türler en az
 * iki kategori, sütun ve çubuk en az üç ayrı gözlem ister. Yalnızca değeri bilinen noktalar sayılır; eksik değer veri
 * noktası değildir. Uygunsa `null`, değilse yöneticiye gösterilen Türkçe
 * neden döner. Kayıtlı eski kompozisyonlar okunmaya devam eder; kural yeni bileşen kurulurken uygulanır.
 */
export function reportChartSparseReason(chart) {
  const shape = REPORT_CHART_SHAPES[chart?.cizim];
  if (!shape || !Array.isArray(chart.seriler) || !chart.seriler.length) return null;
  const known = (point) => point?.olcu?.tur === 'deger';
  const categories = chart.seriler[0].noktalar.filter((_, j) => chart.seriler.some((series) => known(series.noktalar[j]))).length;
  if (shape.zaman) {
    if (categories < 3) return 'Çizgi grafik en az üç dönem ister; iki dönem önceki dönem karşılaştırmalı gösterge kartıyla verilir.';
    const axis = chart.seriler[0].noktalar;
    const temporal = chart.seriler.every(({ noktalar }) => noktalar.length === axis.length && noktalar.every((point, i) => {
      const period = point.olcu?.donem;
      const aligned = axis[i].olcu?.donem;
      return known(point) && isIsoDay(period?.baslangic) && isIsoDay(period?.bitis) && period.baslangic <= period.bitis
        && period.baslangic === aligned?.baslangic && period.bitis === aligned.bitis
        && (i === 0 || followsPeriod(axis[i - 1].olcu?.donem, period));
    }));
    return temporal ? null : 'Çizgi grafik yalnızca dönemler boyunca eğilim gösterir; kategorileri karşılaştırmak için sütun ya da çubuk grafik kullanılır.';
  }
  if (shape.cizelge) return categories < REPORT_TIMELINE_ROWS.enAz ? 'Zaman çizelgesi en az üç görev ister.' : null;
  if (shape.dilim) return chart.seriler[0].noktalar.filter((point) => known(point) && point.olcu.deger > 0).length < 3 ? 'Pasta ve halka grafik en az üç pozitif dilim ister; iki parça gösterge kartıyla daha açık okunur.' : null;
  if (shape.yigin && !chart.seriler.some(({ noktalar }) => noktalar.some((point) => known(point) && point.olcu.deger > 0))) return 'Yığılmış grafik en az bir pozitif değer ister.';
  if (shape.yigin) return categories < 2 ? 'Yığılmış grafik en az iki kategoriyi karşılaştırır; tek kategorinin parçaları gösterge kartıyla verilir.' : null;
  const values = chart.seriler.flatMap((series) => series.noktalar.filter(known));
  const distinct = new Set(values.map(({ olcu }) => olcu.kanitlar?.join('/') ?? olcu));
  return distinct.size < 3 ? 'Sütun ve çubuk grafik en az üç değer ister; bir ya da iki değer gösterge kartıyla daha açık okunur.' : null;
}

/** Zaman ekseninde sıradaki nokta: ardışık dönem, sonraki bir gün sonu ya da aynı günden başlayan birikimli değer. */
function followsPeriod(previous, next) {
  if (!isIsoDay(previous?.bitis) || previous.bitis >= next.bitis) return false;
  return nextIsoDay(previous.bitis) === next.baslangic || previous.baslangic === next.baslangic
    || (previous.baslangic === previous.bitis && next.baslangic === next.bitis);
}

/** Bileşende gösterilen değerlerin kimlikleri: her dolu ölçü hücresi için kanıt göndergeleri (`E1` ya da fark `E1/E2`). */
export function reportComponentValueKeys(component) {
  return measurePositions(component.tur, component.veri).map(([, , cell]) => cell)
    .filter((cell) => cell?.tur === 'deger').map((cell) => cell.kanitlar.join('/'));
}

/** Kart ölçülerinin sunucu sırası; kartlar açık, geciken ve yaklaşan görevleri gösteriyorsa Şekil 1 aynı dağılımı yinelemez. */
export const REPORT_OPEN_TASK_CARD_MEASURES = Object.freeze(['acik', 'geciken', 'yaklasan_7_gun']);
export function reportCardsCoverOpenTasks(cardMeasures) {
  return Array.isArray(cardMeasures) && REPORT_OPEN_TASK_CARD_MEASURES.every((name) => cardMeasures.includes(name));
}

/** Veri anındaki tek anlık durum ölçüsü; birden çok ya da geçersiz değer belirsizdir ve kullanılmaz. */
function snapshotMeasure(pkg, name) {
  const cutoff = parseIsoTimestampNanos(pkg.veri_ani);
  const items = pkg.kanitlar.filter((item) => item?.tur === 'olcu' && item.olcu === name && !item.donem
    && parseIsoTimestampNanos(item.veri_ani) === cutoff && !isSnapshotProjectRow(item, pkg));
  return items.length === 1 && Number.isSafeInteger(items[0].deger) && items[0].deger >= 0 ? items[0] : null;
}

function derived(pkg, type) {
  const matches = (pkg.turetilmis || []).filter((item) => item?.tur === type && isPlainObject(item.deger));
  return matches.length === 1 ? matches[0] : null;
}

/** Açılış kartları ile tekrar denetimi aynı seçilmiş satırları ve doğrulanmış payı kullanır. */
export function reportVisualFacts(pkg) {
  const completions = Array.isArray(pkg.istek.kapsam?.kimlikler) ? periodCompletions(pkg) : { total: null };
  const open = snapshotMeasure(pkg, 'acik');
  const overdue = snapshotMeasure(pkg, 'geciken');
  const dueSoon = snapshotMeasure(pkg, 'yaklasan_7_gun');
  const comparison = derived(pkg, 'karsilastirma');
  const comparisonPeriod = pkg.istek.karsilastirma_donemi;
  const previous = comparison && comparisonPeriod ? pkg.kanitlar.find((item) => item?.tur === 'olcu'
    && item.olcu === 'tamamlanan' && comparison.girdiler?.includes(item.id)
    && item.donem?.baslangic === comparisonPeriod.baslangic && item.donem?.bitis === comparisonPeriod.bitis) : null;
  const overdueShare = derived(pkg, 'gecikme_payi');
  const share = overdueShare && overdueShare.girdiler?.[0] === overdue?.id && overdueShare.girdiler?.[1] === open?.id
    ? delayShare(overdueShare, reportMeasureIndex(pkg), pkg).olcu : null;
  const shownPrevious = completions.total?.tamlik === 'complete' && comparison?.girdiler?.[0] === completions.total.id
    && previous && comparison.girdiler[1] === previous.id && pairedScope(completions.total, previous)
    && Number.isSafeInteger(previous?.deger) && previous.deger >= 0 ? previous : null;
  return { completions, open, overdue, dueSoon, comparison, previous, shownPrevious, share: share?.tur === 'deger' ? share : null };
}

/** Şekil 1 için gerçekten çizilebilen açık görev dağılımının kalan parçası. */
export function openTaskRemainder(facts, cardMeasures) {
  const { open, overdue, dueSoon } = facts;
  if (!open || !overdue || !dueSoon || open.deger === 0) return null;
  // Son kabul kapısı: gösterge kartları açık, geciken ve yaklaşan görev sayılarını zaten gösteriyorsa Şekil 1 aynı
  // dağılımı ikinci kez çizmez (kart değeri olmayan ölçü için oluşmaz; burada üç ölçü de bulunduğundan kartlar vardır).
  if (reportCardsCoverOpenTasks(cardMeasures)) return null;
  const samePopulation = sameScope(open, overdue) && sameScope(open, dueSoon);
  const sameCompleteness = sameCoverage(open, overdue) && sameCoverage(open, dueSoon);
  if (!samePopulation || !sameCompleteness || overdue.deger + dueSoon.deger > open.deger) return null;
  const later = open.deger - overdue.deger - dueSoon.deger;
  if ([overdue.deger, dueSoon.deger, later].filter((value) => value > 0).length < 2) return null;
  return later;
}

/**
 * Sunucunun açılış gösterge kartlarında (ve kartlar açık görev dağılımını göstermiyorsa Şekil 1'de) gösterdiği değer
 * kimlikleri; model kartı ya da grafiği bunları yineleyemez. `cardMeasures` kurumsal stilin kart listesidir (varsayılan
 * kanonik stil). Kartlar dönemde tamamlananı ve varsa önceki dönem değerini, anlık açık, geciken ve yaklaşan sayımları
 * ile gecikme payını gösterir. Diğer açık görevler yalnızca Şekil 1 çizildiğinde görünür.
 * Sunucunun proje tablosu (Tablo 1, kapsamda en az iki proje varken) proje bazında dönemde tamamlananları gösterir; bu
 * değerler de kümededir. `comparisonTable` verildiğinde bu tablonun yerini seçilen karşılaştırma tablosu alır: yalnızca onun
 * gerçekten yazdığı toplam ve proje satırları sayılır; tablo kurulmadıysa hiçbir proje değeri gösterilmiş olmaz. Model tabloları kesin değeri karar bağlamıyla veren ayrı roldedir ve kurala girmez.
 * Kimlikler yalnızca kanıt paketinin tipli alanlarından (ölçü adı, dönem, kapsam) çıkarılır; Türkçe metin yorumlanmaz.
 */
export function reportServerShownValues(evidencePackage, cardMeasures = ['tamamlanan', ...REPORT_OPEN_TASK_CARD_MEASURES], comparisonTable = false) {
  const shown = new Set();
  const pkg = evidencePackage;
  if (!pkg?.istek?.donem || !Array.isArray(pkg.kanitlar)) return shown;
  const facts = reportVisualFacts(pkg);
  const { completions, open: openItem, overdue: overdueItem, dueSoon, shownPrevious, share } = facts;
  if (cardMeasures.includes('tamamlanan') && completions.total) {
    shown.add(completions.total.id);
    if (shownPrevious) shown.add(shownPrevious.id);
  }
  const remainder = openTaskRemainder(facts, cardMeasures);
  const figure = remainder !== null;
  const snapshot = new Map([openItem, overdueItem, dueSoon, snapshotMeasure(pkg, 'acik_diger')]
    .filter(Boolean).map((item) => [item.olcu, item.id]));
  for (const name of REPORT_OPEN_TASK_CARD_MEASURES) if ((figure || cardMeasures.includes(name)) && snapshot.has(name)) shown.add(snapshot.get(name));
  if (figure) {
    const other = snapshotMeasure(pkg, 'acik_diger');
    if (other?.deger === remainder && sameScope(other, openItem) && sameCoverage(other, openItem)) shown.add(other.id);
    if (dueSoon.deger === 0) shown.add(openItem.id + '/' + overdueItem.id);
    if (overdueItem.deger === 0) shown.add(openItem.id + '/' + dueSoon.id);
  }
  if (cardMeasures.includes('geciken') && share) shown.add(share.kanitlar.join('/'));
  // Tablo 1 (en az iki proje varsa) proje bazında dönemde tamamlananları gösterir; aynı değerler kart ya da grafikle
  // yeniden çizilmez. Model tablosu bu kurala girmez.
  if (comparisonTable) {
    const { toplam, gruplar = [] } = pkg.karsilastirmalar ?? {};
    // Toplu satır (`toplu`) hiçbir projenin kendi satırı değildir; adı gerçek bir projeninkine benzeyebilir.
    const listed = gruplar.find(({ boyut }) => boyut === 'proje')?.satirlar ?? [];
    if (completions.total && completions.total.deger === toplam?.tamamlanan) shown.add(completions.total.id);
    for (const item of completions.projects ?? []) if (listed.some(({ ad, tamamlanan, toplu }) => !toplu && ad === item.kapsam[0] && tamamlanan === item.deger)) shown.add(item.id);
  } else if (completions.projects?.length >= 2) {
    if (completions.total) shown.add(completions.total.id);
    for (const item of completions.projects) shown.add(item.id);
  }
  return shown;
}

/**
 * Kart ya da grafik, raporun kartlarında ve grafiklerinde zaten gösterilen değerleri yineliyor mu: kartta tek bir
 * kartın değeri ya da önceki dönem değeri, grafikte bütün dolu ölçü hücreleri önceden gösterilmişse yinelemedir
 * (ör. kartlardaki açık ve geciken sayıları başka bir grafikle yeniden çizilmez). Tablo ve ölçüsüz bileşen bu kurala
 * girmez; grafik, kartta gösterilmeyen bir değer taşıyorsa (ör. proje kırılımı) yeni bilgi verir.
 */
export function reportComponentRepeats(component, shown, keys = reportComponentValueKeys(component)) {
  if (component.tur !== 'gosterge_karti' && component.tur !== 'grafik') return false;
  if (new Set(keys).size !== keys.length) return true;
  if (!keys.length || !shown?.size) return false;
  return component.tur === 'gosterge_karti' ? keys.some((key) => shown.has(key)) : keys.every((key) => shown.has(key));
}

/**
 * Kart ya da grafik kabul edildikten sonra gösterilen değer kümesine eklenen kimlikler. Parça–bütün grafiğinde her kategorinin
 * bütünü de (dilim ya da yığın toplamı) gösterilmiş sayılır; ör. projelere göre geciken + gecikmeyen yığını, projelerin
 * açık görev sayılarını da gösterir.
 */
function canonicalKeys(component, index, evidencePackage) {
  if (component.tur !== 'gosterge_karti' && component.tur !== 'grafik') return [];
  // Yalnız aynı tam kesitte sıfır olan üçüncü parça, farkı doğrudan kalan ölçüsüne eşitler.
  return reportComponentValueKeys(component).map((key) => {
    if (!key.includes('/')) return key;
    const [open, part] = key.split('/').map((ref) => index.get(ref));
    if (open?.olcu !== 'acik' || open.donem || !['geciken', 'yaklasan_7_gun'].includes(part?.olcu)) return key;
    const instant = parseIsoTimestampNanos(open.veri_ani ?? evidencePackage.veri_ani);
    if (instant === null) return key;
    const items = evidencePackage.kanitlar.filter((item) => item.tur === 'olcu' && !item.donem
      && sameScope(open, item) && parseIsoTimestampNanos(item.veri_ani ?? evidencePackage.veri_ani) === instant);
    const unique = (name) => {
      const matches = items.filter((item) => item.olcu === name);
      return matches.length === 1 && completeCount(matches[0]) && Number.isSafeInteger(matches[0].deger) ? matches[0] : null;
    };
    const remainder = unique('acik_diger');
    const other = unique(part.olcu === 'geciken' ? 'yaklasan_7_gun' : 'geciken');
    if (unique('acik') !== open || unique(part.olcu) !== part || !other || !remainder
      || part.deger + other.deger + remainder.deger !== open.deger) return key;
    return other.deger === 0 ? remainder.id : remainder.deger === 0 ? other.id : key;
  });
}

function componentShownKeys(component, index, evidencePackage, wholes) {
  const keys = canonicalKeys(component, index, evidencePackage);
  if (component.tur === 'gosterge_karti') {
    for (const { olcu } of component.veri.kartlar) {
      if (reportShareParts(olcu, (ref) => index.get(ref)?.deger)) keys.push(...olcu.kanitlar.slice(1));
    }
    return keys;
  }
  const shape = REPORT_CHART_SHAPES[component.veri.cizim];
  if (!shape || (!shape.dilim && !shape.yigin)) return keys;
  const columns = shape.dilim ? [component.veri.seriler[0].noktalar.map((point) => point.olcu)]
    : component.veri.seriler[0].noktalar.map((_, j) => component.veri.seriler.map((series) => series.noktalar[j].olcu));
  for (const [i, values] of columns.entries()) {
    const whole = wholes[i];
    // Doğrulanmış bölüntünün yüzdeleri, salt sayımlara ek bilgi verir.
    if (shape.dilim || shape.yigin === 'yuzde') {
      const parts = values.map((cell) => cell.kanitlar.join('/')).sort();
      keys.push('pay:' + whole?.item.id + ':' + parts.join('+'));
    }
    if (whole) keys.push(whole.item.id);
  }
  return keys;
}

/**
 * Gösterge kartı görünümü (Stüdyo ve Word ortak), yalnızca tipli alanlardan: önceki dönem değeri varsa karşılaştırma,
 * yüzde birimli gecikme payı dağılım, değeri sıfırdan büyük geciken görev sayımı risk kartıdır. Artışın iyi ya da kötü
 * olduğu varsayılmaz; risk vurgusu yalnızca ölçünün türünden gelir. `nameOf(ref)` kanıt göndergesinin ölçü adını verir.
 */
export function reportCardVariant(card, nameOf = () => null) {
  if (card?.onceki) return 'karsilastirma';
  const cell = card?.olcu;
  if (cell?.tur !== 'deger') return 'standart';
  if (cell.birim === 'yuzde') return 'dagilim';
  return cell.kanitlar.length === 1 && nameOf(cell.kanitlar[0]) === 'geciken' && cell.deger > 0 ? 'risk' : 'standart';
}

/**
 * Parça–bütün parçasının anlamsal tonu (Stüdyo ve Word ortak; Şekil 1 renk kuralıyla aynı): geciken dikkat, 7 gün
 * içinde terminli yaklaşan, diğer açık görevler ve gecikmemiş açık görevler nötr tondadır. Ton yalnızca ölçü adından
 * gelir; bilinmeyen parça sıradaki seri rengini alır. `nameOf(ref)` kanıt göndergesinin ölçü adını verir.
 */
const PART_TONES = Object.freeze({ [REPORT_TREND_MEASURES.acik]: 'diger', [REPORT_TREND_MEASURES.geciken]: 'dikkat', [REPORT_TREND_MEASURES.gecikmeyen]: 'diger', geciken: 'dikkat', yaklasan_7_gun: 'yaklasan', acik_diger: 'diger', 'acik/geciken': 'diger', 'acik/yaklasan_7_gun': 'diger' });
export function reportChartPartTone(cell, nameOf = () => null) {
  if (cell?.tur !== 'deger') return null;
  return PART_TONES[cell.kanitlar.map((ref) => nameOf(ref)).join('/')] ?? null;
}

/**
 * Grafiğin parça tonları (Stüdyo ve Word ortak): pasta/halka dilimleri ya da yığın katmanları farklı anlamsal parçalarsa
 * (geciken, yaklaşan, diğer) her parça kendi tonunu alır; çizgi grafikte açık ve geciken eğrileri de aynı kuralı izler. Parçalar aynı ölçünün proje kırılımıysa ya da bir parçanın
 * tonu yoksa tonlar kullanılmaz ve sıradaki palet rengi geçerlidir; projelere göre geciken görevler tek renge boyanmaz.
 */
export function reportChartPartTones(chart, nameOf = () => null) {
  const shape = REPORT_CHART_SHAPES[chart?.cizim];
  if (!shape || (!shape.dilim && !shape.yigin && !(shape.zaman && chart.seriler.length > 1))) return null;
  const cells = shape.dilim ? chart.seriler[0].noktalar.map((point) => point.olcu)
    : chart.seriler.map((series) => series.noktalar.find((point) => point.olcu?.tur === 'deger')?.olcu);
  const tones = cells.map((cell) => reportChartPartTone(cell, nameOf));
  return tones.every(Boolean) && new Set(tones).size === tones.length ? Object.freeze(tones) : null;
}

export const REPORT_CARD_VARIANT_LABELS = Object.freeze({ standart: null, karsilastirma: 'Dönem karşılaştırması', risk: 'Dikkat gerektiren gösterge', dagilim: 'Dağılım göstergesi' });

// Kanıt paketinin tarihsel yuvarlaması değişmez. Sunumda yarım basamak iki yönde de sıfırdan uzaklaşır.
export function displayPercent(value, total) {
  if (!Number.isFinite(value) || !Number.isFinite(total) || total <= 0) return null;
  return Math.sign(value) * (Math.round(Math.abs(value) * 1000 / total) / 10);
}

/** Önceki döneme göre değişim: mutlak fark, önceki değer sıfırsa oransal değişim hesaplanmaz (`null`). */
export function reportMeasureChange(current, previous, partialRefs) {
  if (current?.tur !== 'deger' || previous?.tur !== 'deger' || current.birim !== previous.birim) return null;
  const mutlak = current.deger - previous.deger;
  const partial = [current, previous].some((cell) => cell.kanitlar?.some((ref) => partialRefs?.has(ref)));
  if (partial) return Object.freeze({ mutlak: null, oransal: null, yon: null });
  return Object.freeze({ mutlak, oransal: displayPercent(mutlak, previous.deger), yon: mutlak > 0 ? 'artis' : mutlak < 0 ? 'azalis' : 'degisim_yok' });
}

/** Karşılaştırma kartının değişim satırı; yön yalnızca işaret ve sözcükle verilir, renkle iyi/kötü yorumu yapılmaz. */
export function reportMeasureChangeText(current, previous, partialRefs) {
  if (previous?.tur !== 'deger') return 'Önceki dönem: veri yok';
  const change = reportMeasureChange(current, previous, partialRefs);
  const label = previous.donem ? `${formatReportMeasurePeriod(previous)}:` : 'Önceki dönem';
  if (change?.mutlak === null) {
    const reason = current.deger === previous.deger ? 'görünür görev sayısı değişmedi' : 'kısmi görünürlük nedeniyle değişim hesaplanmaz';
    return `${label} ${formatReportMeasure(previous)} · ${reason}`;
  }
  return `${label} ${formatReportMeasure(previous)}` + (change ? reportChangeSuffix(change.mutlak, change.oransal, previous.deger) : '');
}

export function reportChangeSuffix(delta, percent, previous) {
  if (delta === 0) return ' · değişim yok';
  const sign = delta > 0 ? '+' : '−';
  const magnitude = percent === null ? null : Math.abs(percent);
  const relative = magnitude === 0 ? '%0,1’den az' : magnitude !== null ? `${sign}%${DECIMAL.format(magnitude)}`
    : previous === 0 ? 'önceki dönem sıfır olduğundan oransal değişim hesaplanmaz' : 'kısmi görünürlük nedeniyle oran hesaplanmaz';
  return ` · ${delta > 0 ? 'artış' : 'azalış'} ${sign}${INTEGER.format(Math.abs(delta))} (${relative})`;
}

/**
 * Dağılım kartının pay/payda gösterimi: gecikme payı hücresinin kanıtları [F, geciken, açık] sırasıdır; sayımlar
 * `valueOf(ref)` ile kanıttan okunur. Biri bilinmiyorsa `null` (ilerleme çubuğu yalnızca yüzdeyle çizilir).
 */
export function reportShareParts(cell, valueOf = () => null) {
  if (cell?.tur !== 'deger' || cell.birim !== 'yuzde' || cell.kanitlar.length !== 3) return null;
  const [, part, whole] = cell.kanitlar.map((ref) => valueOf(ref));
  return Number.isSafeInteger(part) && Number.isSafeInteger(whole) && whole > 0 && part <= whole ? Object.freeze({ pay: part, payda: whole }) : null;
}

/**
 * Grafik, açıklama ve çalışma kitabı aynı sayımları kullanır. Yuvarlama payı yok etmemeli veya bütüne eşitlememeli.
 * `yerlesim`, belgenin grafik ölçüsü ve yan yana dizilimdir (`reportChartLayout`).
 */
export function reportChartPresentation(data, nameOf, valueOf, yerlesim = null) {
  const labelled = reportChartEvidenceLabels(data, nameOf);
  const chart = CHART_HEIGHTS[yerlesim?.olcu] ? { ...labelled, yerlesim } : labelled;
  if (REPORT_CHART_SHAPES[chart.cizim]?.cizelge) {
    const milestone = ({ olcu }) => nameOf(olcu.kanitlar?.[0]) === REPORT_TIMELINE_MEASURES.kilometreTasi;
    return { ...chart, seriler: chart.seriler.map((series) => ({ ...series, noktalar: series.noktalar.map((point) => (milestone(point) ? { ...point, kilometreTasi: true } : point)) })) };
  }
  if (chart.birim !== 'yuzde') return chart;
  const pointValue = (point) => {
    const parts = reportShareParts(point.olcu, valueOf);
    if (!parts) return point;
    const { pay, payda } = parts;
    const rounded = displayPercent(pay, payda);
    const deger = rounded === 0 || rounded === 100 ? pay * 100 / payda : rounded;
    const plotted = { ...point, olcu: { ...point.olcu, deger } };
    if (deger !== rounded) plotted.payEtiketi = formatReportShare({ pay: rounded, deger: pay, toplam: payda });
    return plotted;
  };
  const plotted = { ...chart };
  plotted.seriler = chart.seriler.map((series) => ({ ...series, noktalar: series.noktalar.map(pointValue) }));
  return plotted;
}

function componentValues(component) {
  return measurePositions(component.tur, component.veri).map(([, , cell]) => cell).filter((cell) => cell?.tur === 'deger');
}

export function reportSourceLabel(refs) {
  return [
    ...(refs.some((ref) => ROTA_REF.test(ref)) ? ['Rota kayıtları'] : []),
    ...(refs.some((ref) => REPORT_SOURCE_REF_PATTERN.test(ref)) ? ['yöneticinin sağladığı ek kaynaklar'] : [])
  ].join(' ve ');
}

/**
 * Kısmi görünürlükteki ölçü kimlikleri: Word için kanıt paketinden (`tamlik`/`kayit_kapsami`), Stüdyo için kanıt
 * görünümünden (`kismi`). İki taraf da aynı kümeyi üretir.
 */
export function reportPartialMeasureRefs(items) {
  return new Set((items ?? []).filter((item) => item?.tur === 'olcu'
    && (item.kismi === true || item.tamlik === 'partial' || item.kayit_kapsami === 'partial')).map((item) => item.id ?? item.kimlik));
}

function partialMeasureLabels(component, cells, partialRefs, labeled) {
  const partial = cells.filter((cell) => cell.kanitlar.some((ref) => partialRefs.has(ref)));
  const describe = (cell) => (cell.kapsam.kimlik ?? 'Rapor kapsamı') + ' (' + formatReportMeasurePeriod(cell) + ')';
  if (component.tur === 'gosterge_karti') {
    return component.veri.kartlar.flatMap(({ olcu, onceki }, i) =>
      [olcu, onceki].filter((cell) => partial.includes(cell)).map((cell) => (i + 1) + '. kart · ' + describe(cell)));
  }
  if (!labeled || partial.length === cells.length) return [...new Set(partial.map(describe))];
  // Boş ölçüler değer dizisinde yer almaz. Etiketi doğrudan kendi satırından veya noktasından al.
  const label = (name, cell) => partial.includes(cell) ? [`${name} · ${describe(cell)}`] : [];
  return component.tur === 'tablo'
    ? component.veri.satirlar.flatMap(({ hucreler }) => label(hucreler[0].metin, hucreler[1]))
    : component.veri.seriler[0].noktalar.flatMap(({ etiket, olcu }) => label(etiket, olcu));
}

const TIMELINE_NOTE = `En çok ${REPORT_TIMELINE_ROWS.enCok} yaklaşan görev; kilometre taşları (◆) ve yüksek öncelikliler önce seçilir.`;

/** Gün sonu sayılarının temeli; alan grafiğinin etiketsiz uçları da burada yazılır. */
function trendNote(chart) {
  const ends = chart.cizim === 'yigilmis_alan'
    ? `${chart.seriler.map(({ ad, noktalar }) => `${ad} ${formatReportMeasure(noktalar[0].olcu)} → ${formatReportMeasure(noktalar.at(-1).olcu)}`).join(' · ')}. ` : '';
  return `${ends}Gün sonu sayıları. Görevler rapor günündeki projesinde sayılır; silinenler yer almaz, yeniden açılıp kapananlar son kapanışına kadar açık sayılır.`;
}

/**
 * Veri bileşeninin altındaki okuma notu (tablo, gösterge kartı, grafik). Stüdyo ve Word aynı metni gösterir. Kaynak,
 * yöntem, dönem ve veri anı belgede yalnızca Kaynak ve Yöntem Notu'nda yazılır; burada yalnızca bileşeni doğru okumak
 * için gerekenler kalır: etiketin karşılığı, raporun dönemi ve veri anı dışındaki ölçüm dönemi, kısmi görünürlük.
 */
export function reportComponentSourceNote(component, partialRefs = new Set(), report = null, entry = null) {
  const cells = componentValues(component);
  const notes = [];
  const catalog = entry?.kaynak.tur === 'olcu';
  const shape = component.tur === 'grafik' ? REPORT_CHART_SHAPES[component.veri.cizim] : null;
  if (shape && !shape.cizelge) {
    const series = component.veri.seriler;
    const mappings = new Set();
    const mapLabel = (label, cells, category = false) => {
      const codes = new Set(cells.filter((cell) => cell.tur === 'deger').map((cell) => cell.kapsam?.kimlik));
      const [code] = codes;
      if (code && codes.size === 1 && !label.endsWith(code) && ((category && catalog) || label.includes('…'))) mappings.add(`${label} → ${code}.`);
    };
    series[0].noktalar.forEach(({ etiket }, j) => mapLabel(etiket, series.map((row) => row.noktalar[j].olcu), true));
    for (const row of series) mapLabel(row.ad, row.noktalar.map(({ olcu }) => olcu));
    notes.push(...mappings);
  }
  if (component.tur !== 'gosterge_karti') {
    const stated = statedMeasurePeriods(report);
    const periods = [...new Set(cells.map(formatReportMeasurePeriod))];
    // Zaman grafiğinin ekseni dönemleri zaten yazar.
    const onAxis = component.tur === 'grafik' && component.veri.seriler.every(({ noktalar }) => (
      noktalar.every(({ etiket, olcu }) => etiket === formatReportMeasurePeriod(olcu))));
    if (shape?.cizelge) notes.push(TIMELINE_NOTE, ...(cells.some(({ kanitlar }) => kanitlar.some((ref) => partialRefs.has(ref))) ? ['Yalnızca görünür görevler arasından seçilir.'] : []));
    else if (shape?.zaman && cells.length && cells.every(({ donem }) => donem.baslangic === donem.bitis)) notes.push(trendNote(component.veri));
    if (!onAxis && !shape?.cizelge && periods.some((period) => !stated.has(period))) notes.push(`Ölçüm dönemi: ${periods.join(', ')}.`);
  }
  if (component.tur === 'tablo') {
    // Satırları farklı kaynaklara dayanan tablolarda satır düzeyinde kaynak ayrımı korunur.
    const groups = new Map();
    component.veri.satirlar.forEach((row, index) => {
      const refs = row.hucreler.flatMap((cell) => (cell.tur === 'deger' ? cell.kanitlar : []));
      const label = reportSourceLabel([...row.kanitlar, ...refs]);
      if (!label) return;
      if (!groups.has(label)) groups.set(label, []);
      groups.get(label).push(index + 1);
    });
    if (groups.size === 1 && !groups.has('Rota kayıtları')) {
      notes.push(`Kaynak: ${groups.keys().next().value}.`);
    } else if (groups.size > 1) {
      for (const [label, rows] of groups) notes.push(`Satır ${rows.join(', ')}: ${label}.`);
    }
  }
  const fromCards = entry?.kaynak.tur === 'taslak' && parseRichTextLayoutId(entry.kaynak.bilesen)?.tur === 'gosterge_karti';
  const partial = shape?.cizelge ? [] : partialMeasureLabels(component, cells, partialRefs, catalog || fromCards);
  if (partial.length) notes.push(`${partial.join(', ')} için değerler yalnızca yetkili görünür görevleri yansıtır.`);
  return notes.join(' ');
}

export function reportComponentHasMeasures(component) {
  return componentValues(component).length > 0;
}

// ------------------------------------------------------------------ B3: model önerisinin bileşene dönüştürülmesi

function measurePositions(type, data) {
  const out = [];
  if (!isPlainObject(data)) return out;
  if (type === 'tablo' && Array.isArray(data.satirlar)) {
    data.satirlar.forEach((row) => { if (isPlainObject(row) && Array.isArray(row.hucreler)) row.hucreler.forEach((cell, index) => out.push([row.hucreler, index, cell])); });
  } else if (type === 'gosterge_karti' && Array.isArray(data.kartlar)) {
    data.kartlar.forEach((card) => {
      if (!isPlainObject(card)) return;
      out.push([card, 'olcu', card.olcu]);
      if (Object.hasOwn(card, 'onceki')) out.push([card, 'onceki', card.onceki]);
    });
  } else if (type === 'grafik' && Array.isArray(data.seriler)) {
    data.seriler.forEach((series) => {
      if (isPlainObject(series) && Array.isArray(series.noktalar)) series.noktalar.forEach((point) => { if (isPlainObject(point)) out.push([point, 'olcu', point.olcu]); });
    });
  }
  return out;
}

/**
 * Bölümde bulunabilecek sabit bloklar tür tekrar sınırından pay alır (ör. açılıştaki sunucu gösterge kartları ve öne
 * çıkan tespit). Pay önceden ayrılır; yönetici sonradan öne çıkan tespit yazsa da kompozisyon sınırı aşılamaz.
 */
export function reportComponentCapacity(sectionId, type, permitted) {
  const fixed = [...(REPORT_SERVER_BLOCKS_BY_ROLE[REPORT_SECTION_ROLE_BY_ID[sectionId]] ?? []), ...(sectionId === 'yonetici_degerlendirmesi' ? ['one_cikan_tespit'] : [])]
    .filter((content) => REPORT_BLOCK_CONTENT_RULES[content].turler[0] === type).length;
  return Math.max(0, Math.min(permitted, REPORT_COMPONENT_MAX_PER_SECTION[type] - fixed));
}

// E3A öneri ve düzenleme biçimlerini de kapsar. Üretilen v3 blokları için daha dar olan son durum ortaktır.
function matchesResolvedMeasure(cell, index, evidencePackage) {
  const [first, second] = cell.kanitlar;
  const proposal = cell.kanitlar.length === 2
    ? { tur: 'fark', eksilen: first, cikan: second }
    : { tur: 'gonderge', gonderge: first };
  const { olcu } = resolveReportMeasure(proposal, index, evidencePackage);
  return olcu?.tur === 'deger' && olcu.deger === cell.deger && olcu.birim === cell.birim
    && olcu.donem.baslangic === cell.donem.baslangic && olcu.donem.bitis === cell.donem.bitis
    && olcu.kapsam.tur === cell.kapsam.tur && olcu.kapsam.kimlik === cell.kapsam.kimlik
    && olcu.kanitlar.length === cell.kanitlar.length && olcu.kanitlar.every((ref, i) => ref === cell.kanitlar[i]);
}

// Kodlar ve sunucunun ad (kod) gösterimi açık kimliktir. Yalın ad ancak ölçü için proje kırılımı varsa bağlayıcıdır.
function measureContext(index, pkg) {
  const labels = new Map();
  const explicit = new Set();
  const breakdowns = new Set();
  const periods = new Set();
  const days = new Set();
  const counts = new Map();
  const add = (label, code, exact) => {
    if (exact) explicit.add(label);
    labels.set(label, labels.has(label) && labels.get(label) !== code ? null : code);
  };
  for (const item of index.values()) {
    if (item.tur === 'olcu') {
      const count = countMeasure(item.id, index, pkg);
      if (count.kod) continue;
      counts.set(item.id, count);
      for (const code of item.kapsam ?? []) add(code, code, true);
      if (count.kapsam.tur === 'proje') breakdowns.add(item.olcu);
      (isTrendMeasure(item.olcu) ? days : periods).add(formatPeriod(count.donem));
    }
    if (item.tur !== 'gorev' || item.kesit_sonrasi_degisti || !item.proje) continue;
    add(item.proje, item.proje, true);
    const name = typeof item.proje_adi === 'string' && item.proje_adi.trim();
    if (name) {
      add(name, item.proje, false);
      add(name + ' (' + item.proje + ')', item.proje, true);
    }
  }
  function projectOf(label, values, otherAxis = false) {
    if (explicit.has(label)) return labels.get(label);
    const code = labels.get(label);
    if (otherAxis || code === undefined || !values.length) return undefined;
    const first = values[0];
    if (!values.some((value) => value.project) && (!code || !breakdowns.has(first.item.olcu))) return undefined;
    // Aynı kapsamda farklı büyüklükleri gösteren etiketler proje ekseni oluşturmaz.
    if (values.every((value) => value.project === first.project) && values.some((value) => value.quantity !== first.quantity)) return undefined;
    return code;
  }
  // Zaman grafiğinin günü sıradan bir tarihle aynı yazılabilir; yalnızca o grafiğin değerini gösteren satır ve noktada dönem adı sayılır.
  const isPeriod = (label, values) => periods.has(label)
    || (days.has(label) && values.some((value) => isTrendMeasure(value?.quantity)));
  const reserved = new Map(labels);
  for (const period of periods) reserved.set(period, null);
  return { reserved, projectOf, isPeriod, counts, comparison: pkg.istek?.karsilastirma_donemi };
}

// Dolu hücrenin sunucu göndergelerini, boş hücrede yalnız üretim sırasında bilinen öneriyi kullan.
function measureIdentity(cell, index, counts) {
  if (cell.tur === 'bos' || cell.tur === 'metin') return null;
  const refs = cell.kanitlar ?? (cell.tur === 'fark' ? [cell.eksilen, cell.cikan]
    : cell.tur === 'oran' ? [cell.pay, cell.payda] : [cell.gonderge]);
  const first = index.get(refs[0]);
  const share = cell.tur === 'oran' || first.tur === 'gecikme_payi';
  const count = counts.get(first.tur === 'gecikme_payi' ? first.girdiler[0] : first.id);
  const quantity = share ? 'gecikme_payi' : refs.map((ref) => index.get(ref).olcu).join('/');
  return { ...count, refs, quantity, unit: share ? 'yuzde' : isTimelineMeasure(quantity) ? 'gun' : 'adet', project: count.kapsam.kimlik,
    period: cell.tur === 'deger' ? formatReportMeasurePeriod(cell) : formatPeriod(count.donem) };
}

// Bağlam atfı hücrenin kanıtlarını yinelemek zorunda değildir. Karşılaştırma ve hesap, satırdaki sayımla çelişemez.
function rowSupports(value, cited, single, { counts, comparison }) {
  if (!cited.length || cited.some((item) => value.refs.includes(item.id))) return true;
  const previous = comparison && value.period === formatPeriod(comparison);
  const matches = cited.filter((item) => item.tur === 'olcu' && value.refs.some((ref) => item.olcu === counts.get(ref)?.item.olcu));
  if (!matches.length) return !single && !previous && value.refs.length === 1;
  return matches.some((item) => {
    const expected = counts.get(item.id);
    return expected && comparable(expected, value)
      && (!single || value.refs.length > 1 || expected.olcu.deger === value.olcu.deger);
  });
}

// Dönem ekseninde aynı büyüklük ve kapsam gerekir. Katalog, kapsam eşitliğini sunucuda gruplar.
export function chartSeriesCompatible(values, drawing, periodLabel, same = sameScope, stored = false) {
  const first = values[0];
  if (!stored && values.some((value) => value.project !== first.project)) {
    if (!values.every((value) => value.project)) return false;
    return values.every((value) => value.quantity === first.quantity && value.period === first.period
      && value.instant === first.instant && Boolean(value.item.donem) === Boolean(first.item.donem));
  }
  const temporal = values.some((value) => value.period !== first.period)
    && (drawing === 'cizgi' || periodLabel || values.every((value) => value.quantity === first.quantity));
  return values.every((value) =>
    (!(temporal || drawing === 'cizgi') || (value.quantity === first.quantity && Boolean(value.item.donem) === Boolean(first.item.donem)))
    && (!temporal || (value.project === first.project && same(value.item, first.item))));
}

/** Dönüşüm seçenekleri, kayıtla aynı kanıt ve etiket kurallarından geçer. */
export function conversionEvidenceCheck(pkg) {
  const index = reportMeasureIndex(pkg);
  const context = measureContext(index, pkg);
  return (component, tur, veri) => {
    const converted = { ...component, tur, veri };
    const issue = generatedIssue(converted, index, null, pkg, context);
    if (issue || component.tur !== 'tablo' || tur === 'tablo') return issue;
    const keys = canonicalKeys(converted, index, pkg);
    return new Set(keys).size !== keys.length ? 'TEKRAR' : null;
  };
}

const completeCount = (item) => item?.tamlik === 'complete' && (item.kayit_kapsami ?? item.tamlik) === 'complete';

/**
 * Parça–bütün grafiği (pasta, halka, yığılmış ve %100 yığılmış): her kategori sütunu aynı bütünün birbirini dışlayan
 * parçalarıdır. Bütün değerler bilinir (eksik değer sıfır sayılmaz), birim sayımdır, parçalar aynı dönem/veri anı ve
 * kapsamdadır ve ilan edilmiş bir bölüntüye aittir. Pasta, halka ve %100 yığın bölüntünün bütün parçalarını, tam
 * görünürlüğü ve sıfırdan büyük bir bütünü ister; parçaların toplamı pakette bulunan bütün ölçüye eşit olmalıdır.
 * Yığılmış grafikte her seri tek parçadır ve kategoriler birbirinden farklı kapsamlardır.
 */
function partWholeIssue(veri, matrix, context, matches = comparable) {
  const shape = REPORT_CHART_SHAPES[veri.cizim];
  if (!shape || (!shape.dilim && !shape.yigin)) return null;
  if (matrix.some((points) => points.some((value) => !value || value.olcu?.tur !== 'deger'))) return 'PARCA';
  if (shape.dilim && matrix[0].every((value) => value.kapsam.tur === 'proje' && value.quantity === matrix[0][0].quantity)) return projectPartitionIssue(matrix[0], context);
  const strict = shape.dilim || shape.yigin === 'yuzde';
  if (shape.yigin && matrix.some((points) => points.some((value) => value.quantity !== points[0].quantity))) return 'PARCA';
  const columns = shape.dilim ? [matrix[0]] : matrix[0].map((_, j) => matrix.map((points) => points[j]));
  const categories = new Set();
  for (const column of columns) {
    const first = column[0];
    if (column.some((value) => value.unit !== 'adet' || !matches(first, value))) return 'PARCA';
    const quantities = column.map((value) => value.quantity);
    if (new Set(quantities).size !== quantities.length) return 'PARCA';
    const partition = REPORT_MEASURE_PARTITIONS.find((entry) => quantities.every((quantity) => entry.parcalar.includes(quantity))
      && (!strict || entry.parcalar.length === quantities.length));
    if (!partition) return 'PARCA';
    const category = `${first.project ?? ''}|${first.period}|${first.instant ?? ''}`;
    if (categories.has(category)) return 'PARCA';
    categories.add(category);
    const total = column.reduce((sum, value) => sum + value.olcu.deger, 0);
    const whole = [...context.counts.values()].find((count) => count.item.olcu === partition.butun && matches(count, first));
    if (whole?.olcu.tur === 'deger' && (total > whole.olcu.deger || (partition.parcalar.length === quantities.length && total !== whole.olcu.deger))) return 'PARCA';
    if (!strict && column.some((value) => !sameCoverage(first.item, value.item))) return 'PARCA';
    context.wholes?.push(whole?.olcu.tur === 'deger' && sameCoverage(first.item, whole.item)
      && total === whole.olcu.deger ? whole : null);
    if (!strict) continue;
    if (!whole || whole.olcu.tur !== 'deger') return 'PARCA';
    if (!completeCount(whole.item) || column.some((value) => value.refs.some((ref) => !completeCount(context.counts.get(ref)?.item)))) return 'PAYDA';
    if (total === 0) return 'PAYDA';
  }
  return null;
}

// Katalog tek raporun aynı veri anındaki sayımlarını taşır. Kapsam eşitliği sunucunun verdiği grup kimliğidir.
export function reportCatalogSliceIssue(chart, measures) {
  const counts = new Map();
  for (const entry of measures.values()) {
    const { olcu, buyukluk, donemli, kapsamGrubu, kismi, kimlik } = entry;
    if (donemli || olcu.tur !== 'deger' || olcu.birim !== 'adet') continue;
    counts.set(kimlik, { olcu, kapsamGrubu, projeSayisi: entry.projeSayisi, kapsam: olcu.kapsam, project: olcu.kapsam.kimlik, quantity: buyukluk,
      unit: olcu.birim, refs: olcu.kanitlar, instant: olcu.donem.baslangic, item: { olcu: buyukluk, tamlik: kismi ? 'partial' : 'complete' } });
  }
  const slices = chart.seriler[0].noktalar.map(({ olcu }) => counts.get(olcu.kanitlar[0]));
  return partWholeIssue(chart, [slices], { counts }, (a, b) => a.kapsamGrubu === b.kapsamGrubu && a.instant === b.instant);
}

/**
 * Proje bölüntüsü (pasta ve halka): aynı anlık sayımın proje kırılımı, pakette o sayım için bulunan bütün proje
 * kırılımını kapsıyorsa kapsam toplamını bölüştürür. Her görev tek projededir ve sunucu kırılımı yalnızca bütün açık
 * görevler listelenen projelerdeyse ekler; yine de parçaların toplamı bütünle eşit olmalıdır. Eksik proje, tekrar,
 * kısmi görünürlük ya da sıfır bütün kabul edilmez; eksik dilim sessizce yeniden oranlanmaz.
 */
function projectPartitionIssue(column, context) {
  const [first] = column;
  if (first.instant === null || column.some((value) => value.refs.length !== 1 || value.unit !== 'adet'
    || value.quantity !== first.quantity || value.instant !== first.instant)) return 'PARCA';
  const projects = new Set(column.map((value) => value.project));
  if (projects.size !== column.length) return 'PARCA';
  const counts = [...context.counts.values()].filter((count) => count.item.olcu === first.quantity && count.instant === first.instant
    && SCOPE_FIELDS.every((field) => count.item[field] === first.item[field]));
  const breakdown = counts.filter((count) => count.kapsam.tur === 'proje');
  const wholes = counts.filter((count) => count.kapsam.tur !== 'proje');
  if (first.projeSayisi > column.length || wholes.length !== 1 || wholes[0].olcu.tur !== 'deger' || breakdown.length !== column.length
    || breakdown.some((count) => !column.some((value) => value.item === count.item))
    || (wholes[0].item.kapsam && !sameCodes(wholes[0].item.kapsam, [...projects]))) return 'PARCA';
  const total = column.reduce((sum, value) => sum + value.olcu.deger, 0);
  if (total !== wholes[0].olcu.deger) return 'PARCA';
  context.wholes?.push(wholes[0]);
  if ([wholes[0], ...column].some((value) => !completeCount(value.item)) || total === 0) return 'PAYDA';
  return null;
}

/**
 * Dönem karşılaştırma kartı: güncel değer rapor dönemine, önceki değer karşılaştırma dönemine ait aynı dönem ölçüsüdür;
 * kapsam ve tamlık aynıdır. Değişim saklanmaz, gösterimde sunucu sayımlarından hesaplanır.
 */
function pairedScope(current, previous) {
  return SCOPE_FIELDS.every((field) => current[field] === previous[field])
    && (SCOPE_FIELDS.some((field) => current[field] != null) || sameCodes(current.kapsam, previous.kapsam));
}

function comparisonCardIssue(current, previous, evidencePackage, counts) {
  const request = evidencePackage?.istek;
  const period = request?.donem;
  const comparison = request?.karsilastirma_donemi;
  if (!current || !period || !comparison || !current.item.donem || current.unit !== 'adet') return 'OLCU';
  if (current.donem.baslangic !== period.baslangic || current.donem.bitis !== period.bitis) return 'OLCU';
  const pair = derived(evidencePackage, 'karsilastirma')?.girdiler;
  const matches = (candidate) => {
    const item = candidate.item;
    const paired = current.kapsam.tur === 'rapor' && current.quantity === 'tamamlanan'
      && pair?.[0] === current.item.id && pair[1] === item.id && pairedScope(current.item, item);
    return item.olcu === current.quantity && item.donem?.baslangic === comparison.baslangic && item.donem.bitis === comparison.bitis
      && candidate.kapsam.tur === current.kapsam.tur && candidate.kapsam.kimlik === current.project && (paired || sameScope(item, current.item));
  };
  if (!previous) return [...counts.values()].some((candidate) => candidate.olcu.tur === 'deger' && matches(candidate)) ? 'OLCU' : null;
  if (previous.quantity !== current.quantity || previous.unit !== current.unit || !matches(previous)
    || previous.item.tamlik !== current.item.tamlik) return 'OLCU';
  return null;
}

// Kanıt kimliği değişmez. Uzun veya çakışan eksen adları sıra numarasıyla ayrılır.
function axisLabels(preferred, originals, reserved, project = false, limit = REPORT_COMPONENT_LIMITS.chartLabelChars) {
  const used = new Set(originals.filter((_, i) => !preferred[i]));
  return preferred.map((base, i) => {
    if (!base) return originals[i];
    if (!reserved && !project && originals[i].startsWith(base + '… (') && /^… \(\d+\)$/u.test(originals[i].slice(base.length))) return originals[i];
    let label = base;
    let n = i + 1;
    if ((reserved?.has(label) && (!project || reserved.get(label) !== label)) || Array.from(label).length > limit || used.has(label)) {
      do {
        const suffix = `… (${n++})`;
        label = Array.from(base).slice(0, limit - suffix.length).join('') + suffix;
      } while (used.has(label) || preferred.includes(label) || originals.includes(label) || reserved?.has(label));
    }
    used.add(label);
    return label;
  });
}

// Projeler ya kategori ya da seridir. Diğer eksen aynı büyüklüğü ve zamanı karşılaştırır.
function alignedProjects(matrix) {
  const known = matrix.flat().filter((value) => value?.olcu.tur === 'deger');
  if (new Set(known.map((value) => value.project)).size < 2) return true;
  if (known.some((value) => !value.project)) return false;
  const bySeries = matrix.every((row) => new Set(row.filter(Boolean).map((value) => value.project)).size <= 1);
  if (!bySeries && matrix.some((row) => new Set(row.filter((value) => value?.olcu.tur === 'deger').map((value) => value.quantity)).size > 1)) return false;
  return matrix[0].every((_, j) => {
    const column = matrix.map((row) => row[j]).filter((value) => value?.olcu.tur === 'deger');
    const first = column[0];
    return column.every((value) => value.period === first.period && value.instant === first.instant
      && (bySeries ? value.quantity === first.quantity : value.project === first.project));
  });
}

export function projectRowLabels(rows, reserved) {
  const projects = rows.map(({ hucreler }) => {
    const codes = new Set(hucreler.filter((cell) => cell.tur === 'deger').map((cell) => cell.kapsam?.kimlik));
    return codes.size === 1 ? [...codes][0] : null;
  });
  if (rows.length < 2 || !projects.every(Boolean) || new Set(projects).size !== projects.length) return null;
  return axisLabels(projects, rows.map((row) => row.hucreler[0].metin), reserved, true);
}

export function projectSeriesLabels(table, reserved) {
  const columns = table.sutunlar.slice(1).map(({ baslik }, i) => ({
    hucreler: [{ tur: 'metin', metin: baslik }, ...table.satirlar.map((row) => row.hucreler[i + 1])]
  }));
  return projectRowLabels(columns, reserved);
}

export function tableChartLabels(components, index, pkg) {
  const result = new Map();
  let context;
  for (const component of components) {
    if (component.tur !== 'tablo') continue;
    context ??= measureContext(index, pkg);
    const labels = projectRowLabels(component.veri.satirlar, context.reserved);
    const series = projectSeriesLabels(component.veri, context.reserved);
    if (series) result.set(component.kimlik, { kategoriler: labels, seriler: series });
    else if (labels) result.set(component.kimlik, labels);
  }
  return result;
}

export function reportChartEvidenceLabels(chart, nameOf, reserved) {
  const shape = REPORT_CHART_SHAPES[chart.cizim];
  // Çizelgenin satırı görevin adıdır; proje kodu ya da ölçü adı onun yerine geçmez.
  if (shape?.cizelge) return chart;
  const quantity = (cell) => cell?.kanitlar?.map(nameOf).join('/');
  const common = (cells) => {
    const quantities = new Set(cells.filter((cell) => cell.tur === 'deger').map(quantity));
    return quantities.size === 1 ? MEASURE_CATALOG_LABELS[[...quantities][0]] : null;
  };
  const rows = chart.seriler.map((series) => series.noktalar.map(({ olcu }) => olcu.kapsam?.kimlik));
  const columns = rows[0].map((_, i) => rows.map((row) => row[i]).find(Boolean));
  const codes = rows.map((row) => row.find(Boolean));
  const bySeries = new Set(codes.filter(Boolean)).size > 1 && rows.every((row) => new Set(row.filter(Boolean)).size <= 1);
  const projectAxis = !bySeries && new Set(columns.filter(Boolean)).size > 1;
  if (reserved && shape?.zaman) {
    const periods = chart.seriler[0].noktalar.map(({ olcu }) => formatReportMeasurePeriod(olcu));
    chart = { ...chart, seriler: chart.seriler.map((series) => ({ ...series,
      noktalar: series.noktalar.map((point, i) => ({ ...point, etiket: periods[i] || point.etiket }))
    })) };
  }
  if (!shape?.yigin && !shape?.dilim && !projectAxis && !bySeries) return chart;
  // Eski karma kapsamlı çizimlerin toplamı bir proje değildir.
  if (chart.seriler.some((series) => series.noktalar.some(({ olcu }) => olcu.tur === 'deger' && !olcu.kapsam?.kimlik))
    && (projectAxis || bySeries)) return chart;
  const categories = chart.seriler[0].noktalar.map((point) => point.etiket);
  const cells = categories.map((_, i) => chart.seriler.map((row) => row.noktalar[i].olcu).find((cell) => cell.tur === 'deger'));
  const temporal = bySeries && new Set(cells.filter(Boolean).map(formatReportMeasurePeriod)).size > 1;
  const preferred = projectAxis ? columns : cells.map((_, i) => {
    if (temporal || !(shape.dilim || bySeries)) return null;
    return common(chart.seriler.map((row) => row.noktalar[i].olcu));
  });
  // Kayıtlı proje adları ve proje kodlarıyla çakışan ölçülerin ayrımları sözlüksüz silinmez.
  const projects = new Set(rows.flat().filter(Boolean));
  const labels = !reserved && (projectAxis || (bySeries && (new Set(preferred).size < preferred.length || preferred.some((label) => projects.has(label)))))
    ? categories : axisLabels(preferred, categories, reserved, projectAxis);
  const originals = chart.seriler.map((series) => series.ad);
  const legends = bySeries ? codes : chart.seriler.map((series) =>
    shape.dilim && !projectAxis ? 'Açık görev' : common(series.noktalar.map(({ olcu }) => olcu)));
  const collision = legends.some((label) => projects.has(label));
  const names = !reserved && (bySeries || (collision && !shape.yigin))
    ? originals : axisLabels(legends, originals, reserved ?? (collision ? projects : null), bySeries);
  const seriler = chart.seriler.map((series, j) => ({
    ad: names[j], noktalar: series.noktalar.map((point, i) => ({ ...point, etiket: labels[i] }))
  }));
  return { ...chart, seriler };
}

function cardMeasureLabel(card, nameOf) {
  const variant = reportCardVariant(card, nameOf);
  if (variant === 'dagilim') return 'Gecikme payı';
  if (variant === 'risk' || card.onceki) {
    const measure = MEASURE_CATALOG_LABELS[nameOf(card.olcu.kanitlar?.[0])];
    const project = card.olcu.kapsam?.kimlik;
    if (!project || !measure) return measure;
    const label = measure + ' · ' + project;
    const limit = REPORT_COMPONENT_LIMITS.cardLabelChars;
    return Array.from(label).length <= limit ? label : Array.from(label).slice(0, limit - 1).join('') + '…';
  }
  return null;
}

function generatedIssue(component, index, chunkSources, evidencePackage, context, proposal = null, stored = false) {
  const { tur, veri, sahip, kaynaklar } = component;
  if (!REPORT_MODEL_COMPONENT_TYPES.includes(tur)) return 'YAPI';
  if (kaynaklar.some((ref) => REPORT_SOURCE_REF_PATTERN.test(ref) && !chunkSources?.has(ref))) return 'GONDERGE';
  const cells = measurePositions(tur, veri).map(([, , cell]) => cell).filter((cell) => cell.tur !== 'metin' && cell.tur !== 'bos');
  if (cells.some((cell) => cell.tur !== 'deger' || cell.kaynak !== 'rota')) return 'OLCU';
  if (!proposal && index && cells.some((cell) => !matchesResolvedMeasure(cell, index, evidencePackage))) return 'OLCU';
  // Tipli değer yalnızca sunucu bileşeninde; metin bileşeni model önerisi ya da 4I-E4A yönetici bileşeni olabilir.
  if (cells.length ? sahip !== 'sunucu' : !['model', 'kullanici'].includes(sahip)) return 'YAPI';
  const identity = (cell, raw) => measureIdentity(cell.tur === 'bos' && raw ? raw : cell, index, context.counts);
  if (tur === 'tablo') {
    for (const [i, row] of veri.satirlar.entries()) {
      if (!row.kanitlar.length) return 'GONDERGE';
      if (!index) continue;
      const cited = row.kanitlar.map((ref) => index.get(ref)).filter((item) => item?.tur === 'olcu' || item?.tur === 'gecikme_payi');
      const columns = row.hucreler.map((cell, j) => identity(cell, proposal?.satirlar[i].hucreler[j]));
      const values = columns.filter(Boolean);
      const labels = row.hucreler.filter((cell) => cell.tur === 'metin').map((cell) => cell.metin);
      const projects = labels.map((label) => context.projectOf(label, values)).filter((code) => code !== undefined);
      // Karşılaştırma satırı birden çok dönem içerebilir. Her açık dönem en az bir ölçüye karşılık gelmeli.
      if (values.length && labels.some((label) => context.isPeriod(label, values) && !values.some((value) => value.period === label))) return 'OLCU';
      const single = cited.length === 1 && row.hucreler.filter((cell) => cell.tur === 'deger').length === 1;
      for (const [j, value] of columns.entries()) {
        if (!value) continue;
        const column = veri.sutunlar[j];
        if (context.isPeriod(column.baslik, [value]) && column.baslik !== value.period) return 'OLCU';
        const project = context.projectOf(column.baslik, values, projects.length > 0 && values.length === 1);
        if (column.birim !== value.unit || (project !== undefined && project !== value.project)) return 'OLCU';
        const total = !value.project && value.refs.some((ref) => row.kanitlar.includes(ref))
          && values.some((other) => other.project && other.olcu.tur === 'deger');
        if (projects.some((code) => code !== value.project && !total)) return 'OLCU';
        if (!rowSupports(value, cited, single && row.hucreler[j].tur === 'deger', context)) return 'OLCU';
      }
    }
    if (!cells.length && (veri.sutunlar.some((column) => column.tur === 'olcu')
      || !veri.satirlar.some((row) => row.hucreler.some((cell) => cell.tur === 'metin')))) return 'VERI_YOK';
  }
  if (index && tur === 'grafik') {
    const matrix = veri.seriler.map((series, i) => series.noktalar.map(({ olcu }, j) =>
      identity(olcu, proposal?.seriler[i].noktalar[j].olcu)));
    // Çizelgenin satırları ayrı görevlerdir; ortak dönem ya da proje ekseni aranmaz.
    if (REPORT_CHART_SHAPES[veri.cizim]?.cizelge) return matrix[0].every((value) => value && isTimelineMeasure(value.quantity)) ? null : 'OLCU';
    // Eski üç çizimin kayıtlı yükleri önceki dönem ve kapsam kurallarını korur. Yeni çizim, öneri ve
    // dönüşümler bu aşamadan önce proje eksenleriyle birlikte doğrulanır.
    const existing = stored && !reportChartIsPartWhole(veri.cizim);
    if (!existing && !alignedProjects(matrix)) return 'OLCU';
    for (const [i, series] of veri.seriler.entries()) {
      const values = matrix[i].filter(Boolean);
      const first = values[0];
      const acrossProjects = values.some((value) => value.project !== first.project);
      if (!chartSeriesCompatible(veri.cizim === 'cizgi' ? values : values.filter((value) => value.olcu.tur === 'deger'), veri.cizim, series.noktalar.some(({ etiket }) => context.isPeriod(etiket, values)), sameScope, existing)) return 'OLCU';
      for (const [j, { etiket }] of series.noktalar.entries()) {
        const value = matrix[i][j];
        if (!value) continue;
        const column = matrix.map((points) => points[j]).filter(Boolean);
        const category = context.projectOf(etiket, values, column.some((point) => point.project !== value.project));
        const legend = !proposal && series.ad === MEASURE_CATALOG_LABELS[value.quantity];
        const name = legend ? undefined : context.projectOf(series.ad, column, acrossProjects);
        if (veri.birim !== value.unit || [category, name].some((code) => code !== undefined && code !== value.project)) return 'OLCU';
        if ([etiket, series.ad].some((label) => context.isPeriod(label, [value]) && label !== value.period)) return 'OLCU';
      }
    }
    const values = matrix.map((points, i) => points.map((value, j) => (value ? { ...value, olcu: veri.seriler[i].noktalar[j].olcu } : null)));
    if (proposal && veri.cizim === 'cizgi' && values.some((row) => row.some((value) => !value?.item.donem))) return 'UYGUNLUK';
    const partWhole = partWholeIssue(veri, values, context);
    if (partWhole) return partWhole;
  }
  if (index && tur === 'gosterge_karti') {
    const cards = veri.kartlar.map(({ olcu }, i) => identity(olcu, proposal?.kartlar[i].olcu));
    const values = cards.filter(Boolean);
    for (const [i, card] of veri.kartlar.entries()) {
      const typed = !proposal && card.etiket === cardMeasureLabel(card, (ref) => index.get(ref)?.olcu);
      const project = typed ? undefined : context.projectOf(card.etiket, values);
      if (cards[i] && project !== undefined && project !== cards[i].project) return 'OLCU';
      if (Object.hasOwn(card, 'onceki')) {
        const previous = identity(card.onceki, proposal?.kartlar[i].onceki);
        const problem = comparisonCardIssue(cards[i], previous, evidencePackage, context.counts);
        if (problem) return problem;
      }
    }
  }
  if (!cells.length && (tur === 'grafik' || tur === 'gosterge_karti')) return 'VERI_YOK';
  return null;
}

function issueCode(error) {
  if (error instanceof ReportComponentError) {
    if (error.code === 'GONDERGE' || (error.code === 'YINELENEN' && /kanitlar|gonderge|kaynaklar/u.test(error.path ?? ''))) return 'GONDERGE';
    if (error.code === 'DEGER' || error.code === 'BIRIM') return 'OLCU';
    if (error.code === 'SINIR' && /\.tur$/u.test(error.path ?? '')) return 'IZIN';
    return 'YAPI';
  }
  throw error;
}

/**
 * Bir anlatı bölümü için modelin önerdiği bileşenleri doğrular, ölçüleri çözer ve geçerli olanları kanonik bileşene
 * çevirir. Geçersiz öneri yalnızca kendi yerinde düşer ve sınırlı bir sorun kaydı üretir; kayıt ham model yükünü,
 * metni ya da göndergeyi taşımaz. Geçerli bileşenlerin kimliği `<bolum>:<tur>.<n>`dir; `n` aynı türdeki önerilerin
 * model sırasındaki numarasıdır (düşen öneri numarasını korur, numara yeniden verilmez).
 *
 * @param {unknown} proposals - Model yanıtındaki `bilesenler` alanı (yoksa `undefined`).
 * @param {{ bolum: { kimlik: string, rol: string, kaynak_izni: string[]|null }, izinli: ReadonlyArray<{ tur: string, en_cok: number }>,
 *           evidencePackage: object, knownRefs: Set<string>, chunkSources: Map<string,string>|null, gosterilen?: Set<string>|null }} context - Bölüm ve
 *           kanıt bağlamı. `gosterilen` raporda zaten gösterilen değer kimlikleridir (sunucu görselleri ve önceki bölümlerin bileşenleri);
 *           verilirse yineleyen bileşen düşer ve kabul edilen bileşenin değerleri kümeye eklenir.
 * @returns {{ bilesenler: object[], sorunlar: object[] }} Kanonik bileşenler (sıra 1'den) ve sorun kayıtları.
 */
export function assembleSectionComponents(proposals, { bolum, izinli, evidencePackage, knownRefs, chunkSources = null, gosterilen = null }) {
  const sectionId = bolum.kimlik;
  const issues = [];
  const issue = (kod, component = null) => issues.push(Object.freeze({ tur: 'bilesen', bolum: sectionId, bilesen: component?.kimlik ?? null, bilesenTuru: component?.tur ?? null, kod }));
  if (proposals == null) return { bilesenler: [], sorunlar: [] };
  if (!Array.isArray(proposals)) {
    issue('YAPI');
    return { bilesenler: [], sorunlar: issues };
  }
  const limit = REPORT_GENERATED_COMPONENT_LIMITS.perSection;
  if (proposals.length > limit) issue('SINIR');
  const allowed = new Map((izinli ?? []).map((choice) => [choice.tur, reportComponentCapacity(sectionId, choice.tur, choice.en_cok)]));
  const ordinals = new Map();
  const accepted = new Map();
  const index = reportMeasureIndex(evidencePackage);
  const context = measureContext(index, evidencePackage);
  const kept = [];
  let heading = null;
  for (const [position, raw] of proposals.slice(0, limit).entries()) {
    const type = isPlainObject(raw) ? raw.tur : null;
    if (heading && (position !== heading.position + 1 || type === 'alt_baslik')) {
      issue('YAPI', heading.component);
      heading = null;
    }
    if (!REPORT_MODEL_COMPONENT_TYPES.includes(type)) {
      issue('YAPI');
      continue;
    }
    const ordinal = (ordinals.get(type) ?? 0) + 1;
    ordinals.set(type, ordinal);
    const identity = { kimlik: `${sectionId}:${type}.${ordinal}`, tur: type };
    if (!allowed.get(type) || (accepted.get(type) ?? 0) >= allowed.get(type)) {
      issue('IZIN', identity);
      continue;
    }
    // Grafik boyutu yalnızca yönetici sunum tercihidir; model önerisinde bulunamaz.
    if (Object.keys(raw).some((key) => key !== 'tur' && key !== 'veri') || !isPlainObject(raw.veri) || (type === 'grafik' && Object.hasOwn(raw.veri, 'boyut'))) {
      issue('YAPI', identity);
      continue;
    }
    const data = structuredClone(raw.veri);
    let failure = null;
    let hasMeasures = false;
    let lostReference = false;
    for (const [holder, key, cell] of measurePositions(type, data)) {
      if (!isPlainObject(cell) || cell.tur === 'metin') continue;
      const resolved = resolveReportMeasure(cell, index, evidencePackage);
      if (resolved.kod) {
        failure = resolved.kod;
        break;
      }
      holder[key] = resolved.olcu;
      hasMeasures ||= resolved.olcu.tur === 'deger';
      lostReference ||= resolved.olcu.tur === 'bos' && cell.tur !== 'bos';
    }
    if (failure) {
      issue(failure, identity);
      continue;
    }
    try {
      const owner = hasMeasures ? 'sunucu' : 'model';
      const candidate = { kimlik: identity.kimlik, tur: type, sira: 1, sahip: owner, icerik: REPORT_COMPONENT_FREE_CONTENT, kaynaklar: [], veri: data };
      let component = validateReportComponent(candidate, { bolum, koken: owner, knownRefs, chunkSources, deriveRefs: true, generated: true });
      // Eksik ölçüde gönderge saklanmaz. Kalan değerlerin bağını da taslağa girmeden önce sınayalım.
      const problem = generatedIssue(component, index, chunkSources, evidencePackage, context, raw.veri)
        ?? (lostReference ? generatedIssue(component, index, chunkSources, evidencePackage, context) : null);
      if (problem) {
        issue(problem, identity);
        continue;
      }
      if (type === 'grafik' || type === 'gosterge_karti') {
        const nameOf = (ref) => index.get(ref)?.olcu;
        const { reserved } = context;
        const cards = component.veri.kartlar;
        const headings = cards && axisLabels(cards.map((card) => cardMeasureLabel(card, nameOf)), cards.map((card) => card.etiket),
          reserved, false, REPORT_COMPONENT_LIMITS.cardLabelChars);
        const veri = type === 'grafik' ? reportChartEvidenceLabels(component.veri, nameOf, reserved) : {
          kartlar: cards.map((card, i) => ({ ...card, etiket: headings[i] }))
        };
        if (type === 'grafik' && REPORT_CHART_SHAPES[veri.cizim].dilim) veri.baslik = veri.seriler[0].ad;
        component = validateReportComponent({ ...candidate, veri }, { bolum, koken: owner, knownRefs, chunkSources, deriveRefs: true, generated: true });
      }
      const wholes = [];
      const normalizedIssue = type === 'grafik' || type === 'gosterge_karti'
        ? generatedIssue(component, index, chunkSources, evidencePackage, { ...context, wholes }) : null;
      if (normalizedIssue) {
        issue(normalizedIssue, identity);
        continue;
      }
      // Son kabul kapısı: az veriye büyük grafik konmaz; raporda zaten gösterilen değerler başka bileşenle yinelenmez.
      if (type === 'grafik' && reportChartSparseReason(component.veri)) {
        issue('UYGUNLUK', identity);
        continue;
      }
      const displayed = componentShownKeys(component, index, evidencePackage, wholes);
      if (reportComponentRepeats(component, gosterilen, displayed)) {
        issue('TEKRAR', identity);
        continue;
      }
      if (type === 'alt_baslik') {
        heading = { component, position };
        continue;
      }
      if (heading) {
        kept.push(heading.component);
        accepted.set('alt_baslik', (accepted.get('alt_baslik') ?? 0) + 1);
        heading = null;
      }
      kept.push(component);
      accepted.set(type, (accepted.get(type) ?? 0) + 1);
      if (gosterilen) displayed.forEach((key) => gosterilen.add(key));
    } catch (error) {
      issue(issueCode(error), identity);
    }
  }
  if (heading) issue('YAPI', heading.component);
  const ordered = kept.map((block, index) => Object.freeze({ ...block, sira: index + 1 }));
  return { bilesenler: ordered, sorunlar: issues };
}

/** Model yeterli grafik önermediğinde sunucunun tamamladığı grafik sayısı: Dengeli sunumda bir, Veri zengin sunumda dört. */
const SERVER_CHART_FLOOR = Object.freeze({ temel: 1, ayrintili: 4 });

/**
 * Kanıt paketindeki ölçülerden kurulabilen grafik önerileri; `bolumler` grafiğin yakıştığı bölümlerin sırasıdır. `yedek`
 * öneri kartlardaki sayıların dağılımını yineler; yalnızca rapor iki grafikten az taşıyorsa eklenir.
 */
function serverChartProposals(pkg) {
  const measure = (ref) => ({ tur: 'gonderge', gonderge: ref.id });
  const rows = (name) => new Map(pkg.kanitlar.filter((item) => item?.olcu === name && isSnapshotProjectRow(item, pkg)).map((item) => [item.kapsam[0], item]));
  const [open, overdue, dueSoon, other] = ['acik', 'geciken', 'yaklasan_7_gun', 'acik_diger'].map(rows);
  const share = ([code, item]) => overdue.get(code).deger / item.deger;
  const projects = [...open].filter(([code, item]) => item.deger > 0 && overdue.has(code)).sort((a, b) => share(b) - share(a) || b[1].deger - a[1].deger);
  const codes = projects.map(([code]) => code);
  // Eksene sığmayan kod kısaltılır; grafiğin bütünü bu yüzden düşmez.
  const labels = axisLabels(codes, codes, null, true);
  const points = (cell) => projects.map(([code, item], index) => ({ etiket: labels[index], olcu: cell(item, overdue.get(code), code) }));
  const chart = (baslik, cizim, seriler, birim = 'adet') => ({ tur: 'grafik', veri: { baslik, cizim, birim, seriler } });
  const projectChart = () => {
    const attention = projects.some(([code]) => overdue.get(code).deger + (dueSoon.get(code)?.deger ?? 0) > 0);
    if (!attention) return chart('Projelere göre açık görevler', 'yatay_cubuk', [{ ad: 'Açık görev', noktalar: points((item) => measure(item)) }]);
    // Projelerin büyüklüğü değil, açık işinin durumu karşılaştırılır; toplam sayı proje adının yanında yazılıdır.
    if (projects.every(([code, item]) => dueSoon.has(code) && other.has(code) && completeCount(item))) {
      return chart('Projelere göre açık görevlerin termin durumu', 'yuzde_yigilmis_yatay_cubuk', [
        { ad: MEASURE_CATALOG_LABELS.geciken, noktalar: points((_, late) => measure(late)) },
        { ad: MEASURE_CATALOG_LABELS.yaklasan_7_gun, noktalar: points((_item, _late, code) => measure(dueSoon.get(code))) },
        { ad: MEASURE_CATALOG_LABELS.acik_diger, noktalar: points((_item, _late, code) => measure(other.get(code))) }
      ]);
    }
    return chart('Projelere göre açık görevlerin gecikme durumu', 'yigilmis_yatay_cubuk', [
      { ad: 'Geciken', noktalar: points((_, late) => measure(late)) },
      { ad: 'Gecikmeyen', noktalar: points((item, late) => ({ tur: 'fark', eksilen: item.id, cikan: late.id })) }
    ]);
  };
  const facts = reportVisualFacts(pkg);
  const parts = [facts.overdue, facts.dueSoon, snapshotMeasure(pkg, 'acik_diger')];
  const trend = (key) => {
    const items = pkg.kanitlar.filter((item) => item?.olcu === REPORT_TREND_MEASURES[key]);
    return { items, son: items.at(-1)?.deger ?? 0, degisir: new Set(items.map((item) => item.deger)).size > 1,
      seri: { ad: MEASURE_CATALOG_LABELS[REPORT_TREND_MEASURES[key]], noktalar: items.map((item) => ({ etiket: formatPeriod(item.donem), olcu: measure(item) })) } };
  };
  const [total, late, due, done] = ['acik', 'geciken', 'termin', 'tamamlanan'].map(trend);
  const upcoming = pkg.kanitlar.filter((item) => isTimelineMeasure(item?.olcu));
  return [
    // İki seri için alan doldurmak bilgi eklemez; ince çizgi yeter. Dönem boyunca hiç değişmeyen stok eğri göstermez.
    ...(late.degisir || total.degisir ? [{
      bolumler: ['yonetici_degerlendirmesi', 'one_cikan_gelismeler', 'riskler'],
      oneri: chart('Açık ve geciken görevlerin seyri', 'cizgi', [total.seri, late.seri])
    }] : []),
    // Model aynı projelerin açık ve geciken görevlerini zaten çizdiyse dağılım ikinci kez çizilmez.
    ...(projects.length ? [{ bolumler: ['riskler', 'faaliyetler'], cizildi: projects.flatMap(([code, item]) => [item.id, overdue.get(code).id]), oneri: projectChart() }] : []),
    // Bir iki görevlik fark hız karşılaştırması sayılmaz.
    ...(due.son >= 5 && done.son >= 5 ? [{
      bolumler: ['yonetici_degerlendirmesi', 'faaliyetler', 'one_cikan_gelismeler'],
      oneri: chart('Termini gelen ve tamamlanan görevler (birikimli)', 'cizgi', [done.seri, due.seri])
    }] : []),
    ...(upcoming.length >= REPORT_TIMELINE_ROWS.enAz ? [{
      bolumler: ['oncelikler', 'riskler', 'faaliyetler'],
      oneri: chart('Yaklaşan görevlerin hedef tarihleri', 'zaman_cizelgesi', [{ ad: 'Hedefe kalan süre', noktalar: timelinePoints(upcoming, measure) }], 'gun')
    }] : []),
    ...(parts.every(Boolean) ? [{
      yedek: true,
      bolumler: ['yonetici_degerlendirmesi', 'faaliyetler'],
      oneri: chart('Açık görevlerin termin dağılımı', 'halka', [{
        ad: 'Açık görevler', noktalar: parts.map((item) => ({ etiket: MEASURE_CATALOG_LABELS[item.olcu], olcu: measure(item) }))
      }])
    }] : [])
  ];
}

/** Çizelge satırları: görevin adı, sığmazsa kısaltılmış; aynı adı taşıyan görevler hedef günüyle, sonra sıra numarasıyla ayrılır. */
function timelinePoints(items, measure) {
  const used = new Set();
  const fit = (text, suffix = '') => {
    const chars = Array.from(text);
    const room = REPORT_COMPONENT_LIMITS.chartLabelChars - Array.from(suffix).length;
    return (chars.length > room ? `${chars.slice(0, room - 1).join('').trimEnd()}…` : text) + suffix;
  };
  return items.map((item) => {
    const ad = visibleReportText(item.baslik) || 'Adsız görev';
    let etiket = fit(ad);
    if (used.has(etiket)) etiket = fit(ad, ` (${formatShortReportDay(item.donem.bitis)})`);
    for (let n = 2; used.has(etiket); n += 1) etiket = fit(ad, ` (${n})`);
    used.add(etiket);
    return { etiket, olcu: measure(item) };
  });
}

/**
 * Model hiç ya da az grafik önerdiyse eksik grafikleri yetkili ölçülerden tamamlar. Önerilerin kabul kuralları modelinkiyle
 * aynıdır (izin, seyreklik, yineleme, bölüntü); uymayan öneri sessizce düşer, değer uydurulmaz.
 *
 * @param {object[]} sections - Bileşenleri kabul edilmiş bölümler (plan sırası).
 * @param {{ gorseller: string, sorunlar: object[], context: (sectionId: string) => object }} options - Sunum, model önerilerinin
 *   sorunları (kullanılmış kimlikler) ve bölümün `assembleSectionComponents` bağlamı.
 * @returns {object[]} Grafikleri tamamlanmış bölümler.
 */
export function completeSectionCharts(sections, { gorseller, sorunlar, context }) {
  const result = new Map(sections.map((section) => [section.kimlik, section]));
  const charts = (section) => section.bilesenler.filter((component) => component.tur === 'grafik').length;
  const floor = SERVER_CHART_FLOOR[gorseller] ?? 0;
  let count = sections.reduce((sum, section) => sum + charts(section), 0);
  if (count >= floor) return sections;
  const plotted = sections.flatMap(({ bilesenler }) => bilesenler).filter(({ tur }) => tur === 'grafik').map(({ kaynaklar }) => new Set(kaynaklar));
  for (const { bolumler, oneri, yedek, cizildi } of serverChartProposals(context(sections[0].kimlik).evidencePackage)) {
    if (count >= floor || (yedek && count >= 2)) break;
    if (cizildi && plotted.some((refs) => cizildi.every((ref) => refs.has(ref)))) continue;
    const order = [...new Set([...bolumler, ...sections.map((section) => section.kimlik)])];
    // Bölümün üretilen bileşen sınırı doluysa grafik oraya eklenmez; aksi hâlde taslağın bütünü geçersiz sayılır.
    const target = order.map((id) => result.get(id)).find((section) => section
      && section.bilesenler.length < REPORT_GENERATED_COMPONENT_LIMITS.perSection
      && charts(section) < (context(section.kimlik).izinli.find((choice) => choice.tur === 'grafik')?.en_cok ?? 0));
    if (!target) break;
    const [component] = assembleSectionComponents([oneri], context(target.kimlik)).bilesenler;
    const used = sorunlar.filter((entry) => entry.bolum === target.kimlik).map((entry) => entry.bilesen);
    const kimlik = component && nextReportComponentId(target.kimlik, 'grafik', target.bilesenler, used);
    if (!kimlik) continue;
    result.set(target.kimlik, Object.freeze({
      ...target, bilesenler: Object.freeze([...target.bilesenler, Object.freeze({ ...component, kimlik, sira: target.bilesenler.length + 1 })])
    }));
    count += 1;
  }
  return sections.map((section) => result.get(section.kimlik));
}

// ------------------------------------------------------------------ B1: kanonik v3 kompozisyon

/**
 * Serbest bileşen yerleşimi: `konum` ya bölümün bütün serbest bileşenlerinde vardır ya hiçbirinde. Tamsayıdır,
 * 0..40 aralığındadır ve azalmaz. Sabit bloklar konum taşımaz. Yerleşim yoksa `null` (4I-E3B/C kompozisyonu aynen).
 */
function componentPlacement(blocks, path) {
  const free = blocks.filter((block) => block.icerik === REPORT_COMPONENT_FREE_CONTENT);
  const placed = blocks.filter((block) => Object.hasOwn(block, 'konum'));
  if (!placed.length) return null;
  if (placed.length !== free.length || placed.some((block) => block.icerik !== REPORT_COMPONENT_FREE_CONTENT)) throw new ReportCompositionError('SIRA', `${path}.bloklar`);
  let previous = 0;
  for (const block of free) {
    if (!Number.isSafeInteger(block.konum) || block.konum < previous || block.konum > MAX_PLACEMENT) throw new ReportCompositionError('SIRA', `${path}.bloklar`);
    previous = block.konum;
  }
  return blocks.map((block) => (block.icerik === REPORT_COMPONENT_FREE_CONTENT ? block.konum : null));
}

function coreProjection(composition) {
  const v2 = composition.rapor.yapi !== null;
  const { yapi, ...report } = composition.rapor;
  return {
    sema: v2 ? REPORT_COMPOSITION_SCHEMA_V2 : REPORT_COMPOSITION_SCHEMA,
    rapor: v2 ? { ...report, yapi } : report,
    bolumler: composition.bolumler.map((section) => {
      const fixed = section.bloklar.filter((block) => block.icerik !== REPORT_COMPONENT_FREE_CONTENT)
        .map(({ veri, ...block }, index) => ({ ...block, sira: index + 1 }));
      const { amac, kaynak_izni: permission, ...rest } = section;
      return {
        ...rest,
        kaynaklar: [...new Set(fixed.flatMap((block) => block.kaynaklar))],
        bloklar: fixed,
        ...(v2 ? { amac, kaynak_izni: permission } : {})
      };
    }),
    ek_kaynaklar: composition.ek_kaynaklar
  };
}

/**
 * v3 kompozisyonunu doğrular. Bölüm, rol, sıra, başlık, kaynak izni ve sunucu blok kuralları v1/v2 doğrulayıcısından
 * (çekirdek izdüşüm), bileşen yükleri, kimlik, sahiplik, tekrar ve alt başlık kuralları bileşen sözleşmesinden gelir.
 * Ek olarak serbest bileşenler anlatı bloğundan hemen sonra bitişik durur ve bölüm göndergeleri bütün blokların
 * göndergelerinin sıralı birleşimidir. `presentation` verildiğinde serbest bileşenler bölümün izin kümesine uymalıdır.
 *
 * @param {object} composition - Aday v3 kompozisyonu.
 * @param {{ knownRefs?: Set<string>, sourcePackage?: object|null, style?: object, presentation?: ReadonlyArray<object>|null, blockCounts?: Map<string, number> }} [options] - Son serbest bileşen yerleştirilmiş alt başlıksa bölümün blok sayısı zorunludur.
 * @returns {object} Dondurulmuş kanonik kompozisyon.
 */
export function validateReportCompositionV3(composition, { knownRefs = null, sourcePackage = null, style, presentation = null, evidencePackage = null, blockCounts = null } = {}) {
  exactKeys(composition, ['sema', 'rapor', 'bolumler', 'ek_kaynaklar'], '$');
  if (composition.sema !== REPORT_COMPOSITION_SCHEMA_V3) throw new ReportCompositionError('SEMA', '$.sema');
  if (!isPlainObject(composition.rapor) || !Object.hasOwn(composition.rapor, 'yapi')) throw new ReportCompositionError('ALAN', '$.rapor');
  if (!Array.isArray(composition.bolumler)) throw new ReportCompositionError('BOLUM', '$.bolumler');
  const structured = composition.rapor.yapi !== null;
  composition.bolumler.forEach((section, index) => {
    exactKeys(section, SECTION_KEYS, `$.bolumler[${index}]`);
    if (!structured && (section.amac !== null || section.kaynak_izni !== null)) throw new ReportCompositionError('ALAN', `$.bolumler[${index}]`);
    if (!Array.isArray(section.bloklar)) throw new ReportCompositionError('BLOK', `$.bolumler[${index}].bloklar`);
    section.bloklar.forEach((block, blockIndex) => exactKeys(block, isPlainObject(block) && Object.hasOwn(block, 'konum') ? PLACED_BLOCK_KEYS : BLOCK_KEYS, `$.bolumler[${index}].bloklar[${blockIndex}]`));
  });
  if (evidencePackage && knownRefs == null) knownRefs = reportCompositionKnownRefs(evidencePackage, sourcePackage);
  const core = validateReportComposition(coreProjection(composition), { knownRefs, sourcePackage, style });
  const chunkSources = sourcePackage ? new Map(sourcePackage.parcalar.map((chunk) => [chunk.kimlik, chunk.kaynak])) : null;
  const measures = evidencePackage ? reportMeasureIndex(evidencePackage) : null;
  const context = measures ? measureContext(measures, evidencePackage) : null;
  const permissions = presentation ? new Map(presentation.map((entry) => [entry.bolum, entry])) : null;
  const sections = composition.bolumler.map((section, index) => {
    const path = `$.bolumler[${index}]`;
    let list;
    const placement = componentPlacement(section.bloklar, path);
    const blockCount = blockCounts?.get(section.kimlik);
    if (placement && section.bloklar.findLast((block) => block.icerik === REPORT_COMPONENT_FREE_CONTENT)?.tur === 'alt_baslik'
      && !Number.isSafeInteger(blockCount)) throw new ReportCompositionError('SIRA', `${path}.bloklar.konum`);
    if (placement && blockCounts?.has(section.kimlik)
      && (!Number.isSafeInteger(blockCount) || blockCount < 0 || placement.some((position) => position > blockCount))) {
      throw new ReportCompositionError('SIRA', `${path}.bloklar`);
    }
    try {
      list = validateReportSectionComponents({ sema: REPORT_COMPONENT_SCHEMA, bolum: section.kimlik, bilesenler: section.bloklar.map(({ konum, ...block }) => block) }, {
        bolum: { kimlik: section.kimlik, rol: section.rol, kaynak_izni: section.kaynak_izni }, knownRefs, chunkSources, generated: true, placement, blockCount
      });
    } catch (error) {
      if (error instanceof ReportComponentError) throw new ReportCompositionError('BLOK', `${path}.bloklar`);
      throw error;
    }
    const free = list.bilesenler.map((block) => block.icerik === REPORT_COMPONENT_FREE_CONTENT);
    const generated = list.bilesenler.filter((_, position) => free[position]);
    const counts = new Map();
    const last = generated.at(-1);
    if ((last?.tur === 'alt_baslik' && !(placement?.[last.sira - 1] < blockCount)) || generated.length > REPORT_GENERATED_COMPONENT_LIMITS.perSection) throw new ReportCompositionError('BLOK', path);
    for (const block of generated) {
      const count = (counts.get(block.tur) ?? 0) + 1;
      // 4I-E4A: yönetici bileşeni yalnızca yönetici düzeninde, kanıtsız vurgu kutusu olarak bulunur.
      if (block.sahip === 'kullanici' && (!placement || block.tur !== 'vurgu_kutusu' || block.veri.kanitlar.length)) throw new ReportCompositionError('BLOK', path);
      if (generatedIssue(block, measures, chunkSources, evidencePackage, context, null, true)
        || count > reportComponentCapacity(section.kimlik, block.tur, REPORT_COMPONENT_MAX_PER_SECTION[block.tur])) {
        throw new ReportCompositionError('BLOK', path);
      }
      counts.set(block.tur, count);
    }
    const first = free.indexOf(true);
    if (first !== -1 && (list.bilesenler[first - 1]?.icerik !== 'anlati' || free.lastIndexOf(true) - first + 1 !== free.filter(Boolean).length)) {
      throw new ReportCompositionError('SIRA', `${path}.bloklar`);
    }
    const refs = [...new Set(list.bilesenler.flatMap((block) => block.kaynaklar))];
    if (!Array.isArray(section.kaynaklar) || refs.length !== section.kaynaklar.length || refs.some((ref, refIndex) => section.kaynaklar[refIndex] !== ref)) throw new ReportCompositionError('GONDERGE', `${path}.kaynaklar`);
    if (permissions && first !== -1) {
      const resolved = permissions.get(section.kimlik);
      try {
        if (!resolved) throw new ReportSectionPresentationError('UYUM', '$.bolum');
        checkComponentsWithinPresentation(list, resolved);
      } catch (error) {
        if (error instanceof ReportSectionPresentationError) throw new ReportCompositionError('BLOK', `${path}.bloklar`);
        throw error;
      }
    }
    const coreSection = core.bolumler[index];
    return Object.freeze({
      kimlik: coreSection.kimlik, rol: coreSection.rol, baslik: coreSection.baslik, sira: coreSection.sira, zorunlu: coreSection.zorunlu,
      sahip: coreSection.sahip, kaynaklar: Object.freeze(refs),
      bloklar: placement ? Object.freeze(list.bilesenler.map((block, position) => (placement[position] === null ? block : Object.freeze({ ...block, konum: placement[position] })))) : list.bilesenler,
      amac: structured ? coreSection.amac : null, kaynak_izni: structured ? coreSection.kaynak_izni : null
    });
  });
  const { yapi, ...report } = core.rapor;
  return Object.freeze({
    sema: REPORT_COMPOSITION_SCHEMA_V3,
    rapor: Object.freeze({ ...report, yapi: yapi ?? null }),
    bolumler: Object.freeze(sections),
    ek_kaynaklar: core.ek_kaynaklar
  });
}

/**
 * Doğrulanmış v1/v2 kompozisyonundan v3 kurar: her blok `veri: null` ile bileşen olur, serbest bileşenler anlatı
 * bloğundan hemen sonra yerleşir ve sıra yeniden numaralanır. Sonuç `validateReportCompositionV3` ile doğrulanır.
 *
 * @param {object} base - `buildReportComposition` çıktısı.
 * @param {Map<string, object[]>} componentsBySection - Bölüm kimliği → kanonik serbest bileşenler.
 * @param {{ knownRefs?: Set<string>, sourcePackage?: object|null, style?: object, presentation?: ReadonlyArray<object>|null }} [options] - Bağlam.
 * @returns {object} Doğrulanmış v3 kompozisyonu.
 */
export function buildReportCompositionV3(base, componentsBySection, options = {}) {
  return validateReportCompositionV3({
    sema: REPORT_COMPOSITION_SCHEMA_V3,
    rapor: { ...base.rapor, yapi: base.rapor.yapi ?? null },
    bolumler: base.bolumler.map((section) => {
      const fixed = section.bloklar.map((block) => ({ ...block, kaynaklar: [...block.kaynaklar], veri: null }));
      const narrative = fixed.findIndex((block) => block.icerik === 'anlati') + 1;
      const free = section.sahip === 'model' ? (componentsBySection.get(section.kimlik) ?? []) : [];
      const blocks = [...fixed.slice(0, narrative), ...free, ...fixed.slice(narrative)].map((block, index) => ({ ...block, sira: index + 1 }));
      return {
        kimlik: section.kimlik, rol: section.rol, baslik: section.baslik, sira: section.sira, zorunlu: section.zorunlu, sahip: section.sahip,
        kaynaklar: [...new Set(blocks.flatMap((block) => block.kaynaklar))], bloklar: blocks,
        amac: section.amac ?? null, kaynak_izni: section.kaynak_izni ? [...section.kaynak_izni] : null
      };
    }),
    ek_kaynaklar: base.ek_kaynaklar
  }, options);
}

// Stüdyo ve Word aynı etkin bölümler, sabit bloklar ve taslağa bağlı bileşenlerden kompozisyonu kurar.
export function composeReportDraft({ draftId, style, plan, draft, evidencePackage, sourcePackage, digests, presentation }) {
  const knownRefs = reportCompositionKnownRefs(evidencePackage, sourcePackage);
  const base = buildReportComposition({
    draftId, style, plan, draft, activeSections: draft.bolumler.map((section) => section.kimlik),
    serverBlocks: {
      kartlar: presentation.kartlar.length > 0, sekil1: Boolean(presentation.sekil1), tablo1: Boolean(presentation.tablo1), ekler: Boolean(presentation.ekler)
    },
    period: evidencePackage.istek.donem, dataInstant: evidencePackage.veri_ani, digests, sourcePackage, knownRefs
  });
  if (!plan.bilesenler) return base;
  for (const section of draft.bolumler) {
    // Doğrudan çağrıda da yerleştirilen başlıklar Word'e yazılacak anlatı ile birlikte denetlenir.
    const placed = (section.bilesenler ?? []).filter((component) => Object.hasOwn(component, 'konum'));
    if (!placed.length) continue;
    const blocks = section.paragraflar.map(({ bicim, metin }) => ({
      tur: bicim?.blok ?? 'paragraf', parcalar: hasRenderableReportText(metin ?? '') ? bicim?.parcalar : []
    }));
    if (placed.some(({ konum }) => !richTextLayoutPositionValid(blocks, konum)) || !layoutHeadingsValid(placed, blocks)) {
      throw new ReportCompositionError('SIRA', `$.bolumler.${section.kimlik}`);
    }
  }
  const components = new Map(draft.bolumler.map((section) => [section.kimlik, section.bilesenler ?? []]));
  return buildReportCompositionV3(base, components, {
    knownRefs, sourcePackage, style, evidencePackage, presentation: reportComponentPresentation(plan.bilesenler),
    blockCounts: new Map(draft.bolumler.map((section) => [section.kimlik, section.paragraflar.length]))
  });
}

/** Kompozisyonun kanıt paketinden ve kaynak paketinden türetilen yetkili gönderge kümesi. */
export function reportCompositionKnownRefs(evidencePackage, sourcePackage = null) {
  return new Set([
    ...(evidencePackage?.kanitlar ?? []).map(({ id }) => id),
    ...(evidencePackage?.turetilmis ?? []).map(({ id }) => id),
    ...reportSourceRefs(sourcePackage)
  ]);
}

/**
 * Tablo ve şekil numaraları: kompozisyon sırasıyla, sunucu tablosu (Tablo 1) ve Şekil 1 dâhil. Stüdyo ve
 * Word aynı işlevi kullanır; numara konumdan türetilir, saklanmaz.
 *
 * @param {object|null} composition - v1/v2/v3 kompozisyonu.
 * @returns {Map<string, { etiket: 'Tablo'|'Şekil', numara: number }>} Blok kimliği → başlık numarası.
 */
export function reportCompositionCaptions(composition) {
  const captions = new Map();
  let tables = 0;
  let figures = 0;
  for (const section of composition?.bolumler ?? []) {
    for (const block of section.bloklar) {
      // Ek tablosu başlığıyla tanınır; Word'de ve Stüdyo'da tablo numarası almaz.
      if (block.tur === 'tablo' && section.kimlik !== 'ekler') captions.set(block.kimlik, { etiket: 'Tablo', numara: (tables += 1) });
      else if (block.tur === 'grafik') captions.set(block.kimlik, { etiket: 'Şekil', numara: (figures += 1) });
    }
  }
  return captions;
}

// Açık numara dizisini tek geçişte oku. Virgülden sonra boşluk gerekir;
// bitişik virgül ondalık ayracıdır. Nokta ve küçük harf sıra sayısını ayırır.
const CAPTION_NUMBERS = /(?<![\p{L}\d])(?<!\d[,./:])(?:([Tt][Aa][Bb][Ll][Oo]|[Şş][Ee][Kk][İiI][Ll])\s+)?(\d+(?!\d|[,./:]\d)(?:['’]\p{L}+)?(?:\s*(?:,(?=\s)|[-–]|[Vv][Ee]|[İiI][Ll][Ee]|[Vv][Ee][Yy][Aa]|[Yy][Aa] [Dd][Aa])\s*(?!\d+['’][ıiuü]?nc[ıiuü])\d+(?!\d|[,./:]\d|\.\s+\p{Ll})(?:['’]\p{L}+)?)*)/gu;
const NUMBER_FIRST = /^\s+numaral[ıiİ]\s+(tablo|şek[iİ]l|şekl(?=[iİe]))(?:lar|ler)?(?:[yn]?[ıiİuüae]|[dt][ae]n?|n?[ıiİuü]n|[dt][ae]k[iİ]|[iİy]?le|yla)?(?!\p{L})/iu;

function mentionsChangedCaption(text, changed) {
  const normalized = text.normalize('NFC').replace(/[‐‑]/gu, '-');
  for (const match of normalized.matchAll(CAPTION_NUMBERS)) {
    const [whole, prefix, numbers] = match;
    const suffix = NUMBER_FIRST.exec(normalized.slice(match.index + whole.length))?.[1];
    if (!prefix && !suffix) continue;
    let previous;
    for (const [, dash, digits] of numbers.matchAll(/(?:([-–])\s*)?(\d+)/gu)) {
      // “Tablo 1 ve 2 numaralı Şekil” iki farklı türdür.
      const label = (previous == null && prefix ? prefix : suffix ?? prefix).replaceAll('I', 'İ').toLocaleLowerCase('tr');
      const affected = changed.get(label === 'şekl' ? 'şekil' : label);
      const number = Number(digits);
      if (affected?.has(number)) return true;
      if (dash && affected && [...affected].some(n => n > Math.min(previous, number) && n < Math.max(previous, number))) return true;
      previous = number;
    }
  }
  return false;
}

// Her başlık, hücre ve liste öğesi bağımsızdır. Kanıt kimlikleri ve teknik alanlar metne katılmaz.
function componentTexts({ veri }) {
  if (!veri) return [];
  return [veri.metin, veri.baslik, ...(veri.ogeler ?? []).map(item => item.metin),
    ...(veri.sutunlar ?? []).map(column => column.baslik),
    ...(veri.satirlar ?? []).flatMap(row => (row.hucreler ?? []).map(cell => cell.metin)),
    ...(veri.kartlar ?? []).map(card => card.etiket),
    ...(veri.seriler ?? []).flatMap(series => [series.ad, ...series.noktalar.map(point => point.etiket)])];
}

/** Kendi başlık numarası veya metnindeki bir göndergenin hedefi değişen bölümler. */
export function staleCaptionMentions(sections, before, after, composition) {
  const changed = new Map();
  for (const [source, target] of [[before, after], [after, before]]) {
    for (const [id, { etiket, numara }] of source) {
      if (target.get(id)?.numara === numara && target.get(id)?.etiket === etiket) continue;
      const label = etiket.toLocaleLowerCase('tr');
      if (!changed.has(label)) changed.set(label, new Set());
      changed.get(label).add(numara);
    }
  }
  if (!changed.size) return [];
  const composed = new Map(composition?.bolumler.map(section => [section.kimlik, section]));
  return sections.filter((section) => {
    const rendered = composed.get(section.kimlik);
    const visible = rendered?.bloklar ?? [];
    if (visible.some(({ kimlik }) => after.has(kimlik) && before.get(kimlik)?.numara !== after.get(kimlik).numara)) return true;
    return [
      rendered?.baslik, ...section.bloklar.map(richTextBlockText), section.one_cikan_tespit,
      ...(section.bilesenler ?? []).flatMap(({ baslik, kaynak }) => [baslik, kaynak?.metin]),
      ...visible.flatMap(componentTexts)
    ].some(text => typeof text === 'string' && mentionsChangedCaption(text, changed));
  }).map(({ kimlik }) => kimlik);
}

/** Sorun kaydının Türkçe açıklaması; bileşen metnini, göndergeyi ya da ham yükü yansıtmaz. */
export function reportComponentIssueText(issue) {
  const label = issue?.bilesenTuru ? REPORT_COMPONENT_TYPE_LABELS[issue.bilesenTuru] : 'Önerilen bileşen';
  const text = REPORT_COMPONENT_ISSUE_TEXT[issue?.kod] ?? REPORT_COMPONENT_ISSUE_TEXT.YAPI;
  const alternative = REPORT_COMPONENT_ISSUE_ALTERNATIVE[issue?.kod];
  return `${label}: ${text}${alternative ? ` ${alternative}` : ''}`;
}
