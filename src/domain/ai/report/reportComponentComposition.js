import { hasRenderableReportText, layoutHeadingsValid, parseRichTextLayoutId, richTextLayoutPositionValid } from './reportRichText.js';
import { parseIsoTimestampNanos, REPORT_SCOPE_TYPES, roundPercent, snapshotBusinessDay } from './reportRequest.js';
import { isIsoDay } from '../isoDay.js';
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
  REPORT_COMPONENT_FREE_CONTENT,
  REPORT_COMPONENT_MAX_PER_SECTION,
  REPORT_COMPONENT_SCHEMA,
  ReportComponentError,
  isReportProjectLabel,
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
export { REPORT_DATA_COMPONENT_TYPES, sectionPresentationConflicts } from './reportSectionPresentation.js';
/** Modelin önerebileceği serbest bileşenler. Anlatı paragrafları `paragraflar` alanındadır; serbest paragraf önerilmez. */
export const REPORT_MODEL_COMPONENT_TYPES = Object.freeze(['alt_baslik', 'madde_listesi', 'numarali_liste', 'tablo', 'gosterge_karti', 'grafik', 'vurgu_kutusu']);
/** Tipli ölçü taşıyabilen bileşenler. Çözülmüş ölçü varsa bileşen sunucu sahipliğinde saklanır. */
export const REPORT_DATA_COMPONENTS = Object.freeze(['tablo', 'gosterge_karti', 'grafik']);
export const REPORT_GENERATED_COMPONENT_LIMITS = Object.freeze({ perSection: 12 });

/** Kapalı yerel sorun kodları ve yöneticiye gösterilen Türkçe açıklama ile desteklenen seçenek. */
export const REPORT_COMPONENT_ISSUE_CODES = Object.freeze(['YAPI', 'GONDERGE', 'OLCU', 'PAYDA', 'VERI_YOK', 'IZIN', 'SINIR']);
export const REPORT_COMPONENT_ISSUE_TEXT = Object.freeze({
  YAPI: 'Önerilen bileşen sözleşmeye uygun kurulamadı; rapora eklenmedi.',
  GONDERGE: 'Bileşen, bu bölümde kullanılamayan ya da kanıt paketinde bulunmayan bir kaynağa dayanıyordu; rapora eklenmedi.',
  OLCU: 'Bileşendeki ölçüler geçersiz ya da karşılaştırılamaz; rapora eklenmedi.',
  PAYDA: 'Oran için geçerli bir payda bulunmadığından değer hesaplanamadı; rapora eklenmedi.',
  VERI_YOK: 'Bu görselleştirme için yetkili kayıtlarda uygun veri yok; değer uydurulmadı ve bileşen rapora eklenmedi.',
  IZIN: 'Bileşen türü bu bölüm için seçilen sunum biçimlerinde yok ya da tekrar sınırını aşıyor; rapora eklenmedi.',
  SINIR: 'Bölümde önerilen bileşen sayısı sınırı aşıldı; fazla öneriler rapora eklenmedi.'
});
export const REPORT_COMPONENT_ISSUE_ALTERNATIVE = Object.freeze({
  VERI_YOK: 'Bölüm anlatısı korunur; veri oluştuğunda rapor yeniden üretilebilir.',
  OLCU: 'Karşılaştırmanın dayandığı ölçüleri kontrol edin.',
  PAYDA: 'Oranın dayandığı sayımları kontrol edin.'
});

export const REPORT_COMPONENT_TYPE_LABELS = Object.freeze({
  paragraf: 'Paragraf', alt_baslik: 'Alt başlık', madde_listesi: 'Madde işaretli liste', numarali_liste: 'Numaralı liste',
  tablo: 'Tablo', gosterge_karti: 'Gösterge kartı', grafik: 'Grafik', vurgu_kutusu: 'Vurgu kutusu'
});
export const REPORT_HIGHLIGHT_LABELS = Object.freeze({ tespit: 'Tespit', risk: 'Risk', karar_ihtiyaci: 'Karar ihtiyacı', bilgi: 'Bilgi' });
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
    && scope?.kimlikler && periodCompletions(evidencePackage).projects.includes(item));
  const kapsam = codes.length === 1 && projectRow ? { tur: 'proje', kimlik: project } : { tur: 'rapor' };
  const known = Number.isSafeInteger(item.deger) && item.deger >= 0 && (item.tamlik === 'complete' || item.tamlik === 'partial');
  const olcu = known ? { tur: 'deger', deger: item.deger, birim: 'adet', donem, kapsam, kaynak: 'rota', kanitlar: [ref] } : { tur: 'bos' };
  return { olcu, donem, kapsam, item, instant: item.donem ? null : parseIsoTimestampNanos(instant) };
}

export const SCOPE_FIELDS = Object.freeze(['sorumlu', 'ekip', 'birim', 'mudurluk', 'direktorluk', 'genel_mudurluk']);

export function sameCodes(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b)) return a == null && b == null;
  const codes = new Set(a);
  return a.length === b.length && codes.size === a.length && new Set(b).size === b.length && b.every((code) => codes.has(code));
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
  if (a.tamlik !== b.tamlik || (a.kayit_kapsami ?? a.tamlik) !== (b.kayit_kapsami ?? b.tamlik)
    || (a.olcu !== b.olcu && !(a.olcu === 'acik' && ['geciken', 'yaklasan_7_gun'].includes(b.olcu)))) return { kod: 'OLCU' };
  if (left.olcu.tur === 'bos' || right.olcu.tur === 'bos') return { olcu: { tur: 'bos' } };
  const difference = left.olcu.deger - right.olcu.deger;
  if (difference < 0) return { kod: 'OLCU' };
  return { olcu: { ...left.olcu, deger: difference, kanitlar: [first, second] } };
}

/** Ölçünün Türkçe gösterimi (Stüdyo ve Word aynı işlevi kullanır). Eksik değer "Veri yok"tur, sıfır yazılmaz. */
export function formatReportMeasure(cell) {
  if (!cell || cell.tur !== 'deger') return 'Veri yok';
  if (cell.birim === 'yuzde') return `%${DECIMAL.format(cell.deger)}`;
  const number = cell.birim === 'adet' ? INTEGER.format(cell.deger) : DECIMAL.format(cell.deger);
  return `${number}${UNIT_SUFFIX[cell.birim] ?? ''}`;
}

const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];

function formatDay(isoDay) {
  const [year, month, day] = isoDay.slice(0, 10).split('-').map(Number);
  return `${day} ${MONTHS[month - 1]} ${year}`;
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

/** Gösterge kartının alt notu: dönem ve (varsa) proje kapsamı; eksik değerde sabit açıklama. Stüdyo ve Word ortaktır. */
export function reportMeasureNote(cell) {
  if (cell?.tur !== 'deger') return 'Yetkili kayıtlarda değer yok';
  return `${formatReportMeasurePeriod(cell)}${cell.kapsam?.tur === 'proje' ? ` · ${cell.kapsam.kimlik}` : ''}`;
}

/** Grafiğin erişilebilir metin açıklaması (Word `descr` ve Stüdyo `aria-label` aynıdır). */
export function reportChartDescription(chart) {
  return `${chart.baslik}: ${chart.seriler.map((entry) => `${entry.ad} — ${entry.noktalar.map((point) => `${point.etiket} ${formatReportMeasure(point.olcu)}`).join(', ')}`).join('; ')}`;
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
    return component.veri.kartlar.flatMap(({ olcu }, i) => partial.includes(olcu) ? [(i + 1) + '. kart · ' + describe(olcu)] : []);
  }
  if (!labeled || partial.length === cells.length) return [...new Set(partial.map(describe))];
  // Boş ölçüler değer dizisinde yer almaz. Etiketi doğrudan kendi satırından veya noktasından al.
  const label = (name, cell) => partial.includes(cell) ? [`${name} · ${describe(cell)}`] : [];
  return component.tur === 'tablo'
    ? component.veri.satirlar.flatMap(({ hucreler }) => label(hucreler[0].metin, hucreler[1]))
    : component.veri.seriler[0].noktalar.flatMap(({ etiket, olcu }) => label(etiket, olcu));
}

/**
 * Veri bileşeninin kaynak notu (tablo, gösterge kartı, grafik). Stüdyo ve Word aynı metni gösterir. Ölçülerden biri
 * kısmi görünürlükteyse not, değerlerin yalnızca yetkili görünür görevleri yansıttığını açıkça söyler.
 */
export function reportComponentSourceNote(component, partialRefs = new Set(), period = null, scope = null, entry = null) {
  const cells = componentValues(component);
  const source = reportSourceLabel(component.kaynaklar);
  const notes = source ? [`Dayanak: ${source}.`] : [];
  if (entry?.baslik) notes.push('Başlık yönetici tarafından belirlenmiştir.');
  const catalog = entry?.kaynak.tur === 'olcu';
  if (catalog) notes.push('Yönetici, ölçüleri yetkili katalogdan seçmiştir.');
  if (catalog && component.tur === 'grafik') {
    for (const { etiket, olcu } of component.veri.seriler[0].noktalar) {
      if (olcu.kapsam?.tur === 'proje' && !etiket.endsWith(olcu.kapsam.kimlik)) notes.push(`${etiket} → ${olcu.kapsam.kimlik}.`);
    }
  }
  if (component.tur === 'tablo') {
    if (entry?.kaynak.tur !== 'olcu' && component.veri.sutunlar.some((column) => column.tur === 'metin')) notes.push('Tablo metni Bilgin önerisidir.');
    if (!cells.length && period) notes.push(`Rapor dönemi: ${formatPeriod(period)}.`);
    const groups = new Map();
    component.veri.satirlar.forEach((row, i) => {
      const refs = row.hucreler.flatMap((cell) => cell.tur === 'deger' ? cell.kanitlar : []);
      const label = reportSourceLabel([...row.kanitlar, ...refs]);
      if (!groups.has(label)) groups.set(label, []);
      groups.get(label).push(i + 1);
    });
    if (groups.size > 1) {
      for (const [label, rows] of groups) notes.push(`Satır ${rows.join(', ')}: ${label}.`);
    }
  }
  if (cells.length) notes.push('Tipli ölçüler yetkili Rota kayıtlarından sunucu tarafından çözülmüştür.');
  if (cells.length && component.tur !== 'gosterge_karti') {
    const periods = [...new Set(cells.map(formatReportMeasurePeriod))];
    notes.push(`Ölçüm dönemi: ${periods.join(', ')}.`);
  }
  const fromCards = entry?.kaynak.tur === 'taslak' && parseRichTextLayoutId(entry.kaynak.bilesen)?.tur === 'gosterge_karti';
  const partial = partialMeasureLabels(component, cells, partialRefs, catalog || fromCards);
  if (partial.length) notes.push(`${partial.join(', ')} için değerler yalnızca yetkili görünür görevleri yansıtır.`);
  if (cells.length && scope) notes.push('Rapor kapsamı: ' + scope + '.');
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
    data.kartlar.forEach((card) => { if (isPlainObject(card)) out.push([card, 'olcu', card.olcu]); });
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
      periods.add(formatPeriod(count.donem));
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
  return { projectOf, periods, counts, comparison: pkg.istek?.karsilastirma_donemi };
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
  return { ...count, refs, quantity, unit: share ? 'yuzde' : 'adet', project: count.kapsam.kimlik,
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
export function chartSeriesCompatible(values, drawing, periodLabel, same = sameScope) {
  const first = values[0];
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
  return (component, tur, veri) => generatedIssue({ ...component, tur, veri }, index, null, pkg, context);
}

function generatedIssue(component, index, chunkSources, evidencePackage, context, proposal = null) {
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
      if (values.length && labels.some((label) => context.periods.has(label) && !values.some((value) => value.period === label))) return 'OLCU';
      const single = cited.length === 1 && row.hucreler.filter((cell) => cell.tur === 'deger').length === 1;
      for (const [j, value] of columns.entries()) {
        if (!value) continue;
        const column = veri.sutunlar[j];
        if (context.periods.has(column.baslik) && column.baslik !== value.period) return 'OLCU';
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
    for (const [i, series] of veri.seriler.entries()) {
      const values = matrix[i].filter(Boolean);
      const first = values[0];
      const acrossProjects = values.some((value) => value.project !== first.project);
      if (!chartSeriesCompatible(values, veri.cizim, series.noktalar.some(({ etiket }) => context.periods.has(etiket)))) return 'OLCU';
      for (const [j, { etiket }] of series.noktalar.entries()) {
        const value = matrix[i][j];
        if (!value) continue;
        const column = matrix.map((points) => points[j]).filter(Boolean);
        const category = context.projectOf(etiket, values, column.some((point) => point.project !== value.project));
        const name = context.projectOf(series.ad, column, acrossProjects);
        if (veri.birim !== value.unit || [category, name].some((code) => code !== undefined && code !== value.project)) return 'OLCU';
        if ([etiket, series.ad].some((label) => context.periods.has(label) && label !== value.period)) return 'OLCU';
      }
    }
  }
  if (index && tur === 'gosterge_karti') {
    const cards = veri.kartlar.map(({ olcu }, i) => identity(olcu, proposal?.kartlar[i].olcu));
    const values = cards.filter(Boolean);
    for (const [i, card] of veri.kartlar.entries()) {
      const project = context.projectOf(card.etiket, values);
      if (cards[i] && project !== undefined && project !== cards[i].project) return 'OLCU';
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
 *           evidencePackage: object, knownRefs: Set<string>, chunkSources: Map<string,string>|null }} context - Bölüm ve kanıt bağlamı.
 * @returns {{ bilesenler: object[], sorunlar: object[] }} Kanonik bileşenler (sıra 1'den) ve sorun kayıtları.
 */
export function assembleSectionComponents(proposals, { bolum, izinli, evidencePackage, knownRefs, chunkSources = null }) {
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
    if (Object.keys(raw).some((key) => key !== 'tur' && key !== 'veri') || !isPlainObject(raw.veri)) {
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
      const component = validateReportComponent(candidate, { bolum, koken: owner, knownRefs, chunkSources, deriveRefs: true, generated: true });
      // Eksik ölçüde gönderge saklanmaz. Kalan değerlerin bağını da taslağa girmeden önce sınayalım.
      const problem = generatedIssue(component, index, chunkSources, evidencePackage, context, raw.veri)
        ?? (lostReference ? generatedIssue(component, index, chunkSources, evidencePackage, context) : null);
      if (problem) {
        issue(problem, identity);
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
    } catch (error) {
      issue(issueCode(error), identity);
    }
  }
  if (heading) issue('YAPI', heading.component);
  const ordered = kept.map((block, index) => Object.freeze({ ...block, sira: index + 1 }));
  return { bilesenler: ordered, sorunlar: issues };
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
      if (generatedIssue(block, measures, chunkSources, evidencePackage, context)
        || count > reportComponentCapacity(section.kimlik, block.tur, REPORT_COMPONENT_MAX_PER_SECTION[block.tur])) {
        throw new ReportCompositionError('BLOK', path);
      }
      counts.set(block.tur, count);
    }
    const first = free.indexOf(true);
    if (first !== -1 && (list.bilesenler[0].icerik !== 'anlati' || free.lastIndexOf(true) - first + 1 !== free.filter(Boolean).length || first !== 1)) {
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
      const narrative = fixed[0]?.icerik === 'anlati' ? 1 : 0;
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
 * Tablo ve şekil numaraları: kompozisyon sırasıyla, sunucu tabloları (Tablo 1, Ek A) ve Şekil 1 dâhil. Stüdyo ve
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
      if (block.tur === 'tablo') captions.set(block.kimlik, { etiket: 'Tablo', numara: (tables += 1) });
      else if (block.tur === 'grafik') captions.set(block.kimlik, { etiket: 'Şekil', numara: (figures += 1) });
    }
  }
  return captions;
}

/** Sorun kaydının Türkçe açıklaması; bileşen metnini, göndergeyi ya da ham yükü yansıtmaz. */
export function reportComponentIssueText(issue) {
  const label = issue?.bilesenTuru ? REPORT_COMPONENT_TYPE_LABELS[issue.bilesenTuru] : 'Önerilen bileşen';
  const text = REPORT_COMPONENT_ISSUE_TEXT[issue?.kod] ?? REPORT_COMPONENT_ISSUE_TEXT.YAPI;
  const alternative = REPORT_COMPONENT_ISSUE_ALTERNATIVE[issue?.kod];
  return `${label}: ${text}${alternative ? ` ${alternative}` : ''}`;
}
