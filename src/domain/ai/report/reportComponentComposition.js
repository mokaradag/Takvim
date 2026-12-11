import {
  REPORT_BLOCK_CONTENT_RULES,
  REPORT_COMPOSITION_SCHEMA,
  REPORT_COMPOSITION_SCHEMA_V2,
  REPORT_SECTION_ROLE_BY_ID,
  REPORT_SERVER_BLOCKS_BY_ROLE,
  ReportCompositionError,
  validateReportComposition
} from './reportComposition.js';
import {
  REPORT_COMPONENT_FREE_CONTENT,
  REPORT_COMPONENT_LIMITS,
  REPORT_COMPONENT_MAX_PER_SECTION,
  REPORT_COMPONENT_SCHEMA,
  ReportComponentError,
  reportComponentPayloadRefs,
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
 *     vardır: aynı birim, dönem ve kapsamdaki iki sayımın yüzde oranı ve farkı. Payda sıfır ya da yoksa oran üretilmez.
 *   - Geçersiz isteğe bağlı bileşen yalnızca kendi yerinde düşer; geçerli rapor korunur ve sınırlı, içeriksiz bir
 *     sorun kaydı yöneticinin açık kararını bekler. Otomatik onarım, yeniden deneme ve gizli model çağrısı yoktur.
 *   - Türkçe anlam çıkarımı yapılmaz: hiçbir karar düzenli ifade, sözcük listesi ya da metin benzerliğiyle verilmez.
 */

export const REPORT_COMPOSITION_SCHEMA_V3 = '4i-kompozisyon-3';
/** Stüdyo arayüzü bileşen sözleşmelerine yalnızca bu modül üzerinden erişir (tek giriş noktası). */
export { REPORT_COMPONENT_MAX_PER_SECTION };
export { REPORT_DATA_COMPONENT_TYPES } from './reportSectionPresentation.js';
/** Modelin önerebileceği serbest bileşenler. Anlatı paragrafları `paragraflar` alanındadır; serbest paragraf önerilmez. */
export const REPORT_MODEL_COMPONENT_TYPES = Object.freeze(['alt_baslik', 'madde_listesi', 'numarali_liste', 'tablo', 'gosterge_karti', 'grafik', 'vurgu_kutusu']);
/** Sayısal ölçü taşıyan bileşenler: değerleri sunucu çözer, bileşen sunucu sahipliğinde saklanır. */
export const REPORT_DATA_COMPONENTS = Object.freeze(['tablo', 'gosterge_karti', 'grafik']);
export const REPORT_GENERATED_COMPONENT_LIMITS = Object.freeze({ perSection: 12 });

/** Kapalı yerel sorun kodları ve yöneticiye gösterilen Türkçe açıklama ile desteklenen seçenek. */
export const REPORT_COMPONENT_ISSUE_CODES = Object.freeze(['YAPI', 'GONDERGE', 'OLCU', 'PAYDA', 'VERI_YOK', 'IZIN', 'SINIR']);
export const REPORT_COMPONENT_ISSUE_TEXT = Object.freeze({
  YAPI: 'Önerilen bileşen sözleşmeye uygun kurulamadı; rapora eklenmedi.',
  GONDERGE: 'Bileşen, bu bölümde kullanılamayan ya da kanıt paketinde bulunmayan bir kaynağa dayanıyordu; rapora eklenmedi.',
  OLCU: 'Bileşendeki ölçüler aynı birim, dönem ve kapsamda olmadığından karşılaştırılamadı; rapora eklenmedi.',
  PAYDA: 'Oran için geçerli bir payda bulunmadığından değer hesaplanamadı; rapora eklenmedi.',
  VERI_YOK: 'Bu görselleştirme için yetkili kayıtlarda uygun veri yok; değer uydurulmadı ve bileşen rapora eklenmedi.',
  IZIN: 'Bileşen türü bu bölüm için seçilen sunum biçimlerinde yok ya da tekrar sınırını aşıyor; rapora eklenmedi.',
  SINIR: 'Bölümde önerilen bileşen sayısı sınırı aşıldı; fazla öneriler rapora eklenmedi.'
});
export const REPORT_COMPONENT_ISSUE_ALTERNATIVE = Object.freeze({
  VERI_YOK: 'Bölüm anlatısı korunur; veri oluştuğunda rapor yeniden üretilebilir.',
  OLCU: 'Karşılaştırma bölüm anlatısında nitel olarak korunur.',
  PAYDA: 'Değerler ayrı ayrı anlatıda ve göstergelerde izlenebilir.'
});

export const REPORT_COMPONENT_TYPE_LABELS = Object.freeze({
  paragraf: 'Paragraf', alt_baslik: 'Alt başlık', madde_listesi: 'Madde işaretli liste', numarali_liste: 'Numaralı liste',
  tablo: 'Tablo', gosterge_karti: 'Gösterge kartı', grafik: 'Grafik', vurgu_kutusu: 'Vurgu kutusu'
});
export const REPORT_HIGHLIGHT_LABELS = Object.freeze({ tespit: 'Tespit', risk: 'Risk', karar_ihtiyaci: 'Karar ihtiyacı', bilgi: 'Bilgi' });
const UNIT_SUFFIX = Object.freeze({ adet: '', yuzde: '', gun: ' gün', is_gunu: ' iş günü', saat: ' saat' });

const SECTION_KEYS = ['kimlik', 'rol', 'baslik', 'sira', 'zorunlu', 'sahip', 'kaynaklar', 'bloklar', 'amac', 'kaynak_izni'];
const BLOCK_KEYS = ['kimlik', 'tur', 'sira', 'sahip', 'icerik', 'kaynaklar', 'veri'];
const SCOPE_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]*$/u;
const ROTA_REF = /^[EF][1-9]\d{0,14}$/u;
const DAY = /^\d{4}-\d{2}-\d{2}/u;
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
    bolumler: Object.freeze(resolved.map((entry) => Object.freeze({
      bolum: entry.bolum,
      kaynak: entry.kaynak,
      izinli: Object.freeze(entry.izinli.filter((choice) => REPORT_MODEL_COMPONENT_TYPES.includes(choice.tur))
        .map((choice) => Object.freeze({ tur: choice.tur, en_cok: reportComponentCapacity(entry.bolum, choice.tur, choice.en_cok) }))
        .filter((choice) => choice.en_cok > 0))
    })))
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

function snapshotPeriod(item, evidencePackage) {
  const instant = typeof item.veri_ani === 'string' ? item.veri_ani : evidencePackage?.veri_ani;
  const day = typeof instant === 'string' && DAY.test(instant) ? instant.slice(0, 10) : null;
  return day ? { baslangic: day, bitis: day } : null;
}

function measureScope(item, evidencePackage) {
  const codes = Array.isArray(item.kapsam) ? item.kapsam : [];
  if (evidencePackage?.istek?.kapsam?.tur !== 'proje' && codes.length === 1 && typeof codes[0] === 'string'
    && SCOPE_ID.test(codes[0]) && codes[0].length <= REPORT_COMPONENT_LIMITS.scopeIdChars) {
    return { tur: 'proje', kimlik: codes[0] };
  }
  return { tur: 'rapor' };
}

/**
 * Rota sayım ölçüsü. Kısmi görünürlükteki ölçü (`tamlik: 'partial'`) bugünkü sunucu kartları gibi yöneticinin yetkili
 * olduğu görünür görevlerin değeridir; bileşen notu bunu açıkça söyler (`reportComponentSourceNote`). Değer yoksa ya da
 * tamlık bilinmiyorsa eksik değerdir; sıfır sayılmaz.
 */
function countMeasure(ref, index, evidencePackage) {
  const item = index.get(ref);
  if (!item) return { kod: 'GONDERGE' };
  if (item.tur !== 'olcu') return { kod: 'OLCU' };
  const period = isPlainObject(item.donem) && typeof item.donem.baslangic === 'string' && typeof item.donem.bitis === 'string'
    ? { baslangic: item.donem.baslangic, bitis: item.donem.bitis } : snapshotPeriod(item, evidencePackage);
  if (!period) return { kod: 'OLCU' };
  const scope = measureScope(item, evidencePackage);
  const known = Number.isSafeInteger(item.deger) && item.deger >= 0 && (item.tamlik === 'complete' || item.tamlik === 'partial');
  return { olcu: known ? { tur: 'deger', deger: item.deger, birim: 'adet', donem: period, kapsam: scope, kaynak: 'rota', kanitlar: [ref] } : { tur: 'bos' }, donem: period, kapsam: scope };
}

const sameJson = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const round2 = (value) => Math.round(value * 100) / 100;

/**
 * Model ölçü önerisini sunucu değerine çevirir. Desteklenen biçimler: `{ tur:'gonderge', gonderge }` (Rota sayımı ya da
 * gecikme payı türetimi), `{ tur:'oran', pay, payda }` ve `{ tur:'fark', eksilen, cikan }`. Hesaplar aynı birim, dönem ve
 * kapsam ister; eksik değer eksik kalır. Başarısızlık kapalı kodla döner, değer uydurulmaz.
 *
 * @param {object} cell - Model ölçü hücresi.
 * @param {Map<string, object>} index - `reportMeasureIndex` çıktısı.
 * @param {object} evidencePackage - Kanıt paketi (veri anı ve kapsam türü için).
 * @returns {{ olcu: object }|{ kod: string }} Çözüm ya da sorun kodu.
 */
export function resolveReportMeasure(cell, index, evidencePackage) {
  if (!isPlainObject(cell)) return { kod: 'YAPI' };
  if (cell.tur === 'bos') return { olcu: { tur: 'bos' } };
  if (cell.tur === 'gonderge') {
    if (Object.keys(cell).length !== 2 || typeof cell.gonderge !== 'string' || !ROTA_REF.test(cell.gonderge)) return { kod: 'GONDERGE' };
    const item = index.get(cell.gonderge);
    if (item?.tur === 'gecikme_payi') {
      const share = item.deger?.oran_yuzde;
      const open = (item.girdiler ?? []).map((id) => countMeasure(id, index, evidencePackage)).find((entry) => entry.olcu);
      if (!open) return { kod: 'OLCU' };
      return { olcu: Number.isFinite(share) && share >= 0 && share <= 100
        ? { tur: 'deger', deger: round2(share), birim: 'yuzde', donem: open.donem, kapsam: open.kapsam, kaynak: 'rota', kanitlar: [cell.gonderge, ...open.olcu.kanitlar] }
        : { tur: 'bos' } };
    }
    const resolved = countMeasure(cell.gonderge, index, evidencePackage);
    return resolved.kod ? resolved : { olcu: resolved.olcu };
  }
  const pair = cell.tur === 'oran' ? ['pay', 'payda'] : cell.tur === 'fark' ? ['eksilen', 'cikan'] : null;
  if (!pair || Object.keys(cell).length !== 3 || pair.some((key) => typeof cell[key] !== 'string' || !ROTA_REF.test(cell[key]))) return { kod: 'YAPI' };
  if (cell[pair[0]] === cell[pair[1]]) return { kod: 'OLCU' };
  const [left, right] = pair.map((key) => countMeasure(cell[key], index, evidencePackage));
  if (left.kod || right.kod) return { kod: left.kod ?? right.kod };
  if (!sameJson(left.donem, right.donem) || !sameJson(left.kapsam, right.kapsam)) return { kod: 'OLCU' };
  if (left.olcu.tur === 'bos' || right.olcu.tur === 'bos') return { olcu: { tur: 'bos' } };
  const base = { donem: left.donem, kapsam: left.kapsam, kaynak: 'rota', kanitlar: [cell[pair[0]], cell[pair[1]]] };
  if (cell.tur === 'oran') {
    if (right.olcu.deger <= 0) return { kod: 'PAYDA' };
    const share = round2((left.olcu.deger / right.olcu.deger) * 100);
    if (share > 100) return { kod: 'OLCU' };
    return { olcu: { tur: 'deger', deger: share, birim: 'yuzde', ...base } };
  }
  const difference = left.olcu.deger - right.olcu.deger;
  if (difference < 0) return { kod: 'OLCU' };
  return { olcu: { tur: 'deger', deger: difference, birim: 'adet', ...base } };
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
  const { baslangic, bitis } = cell.donem;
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

function componentMeasureRefs(component) {
  const data = component?.veri;
  if (!isPlainObject(data)) return [];
  const cells = component.tur === 'tablo' ? (data.satirlar ?? []).flatMap((row) => row.hucreler ?? [])
    : component.tur === 'gosterge_karti' ? (data.kartlar ?? []).map((card) => card.olcu)
      : component.tur === 'grafik' ? (data.seriler ?? []).flatMap((series) => (series.noktalar ?? []).map((point) => point.olcu)) : [];
  return cells.filter((cell) => cell?.tur === 'deger').flatMap((cell) => cell.kanitlar ?? []);
}

/**
 * Kısmi görünürlükteki ölçü kimlikleri: Word için kanıt paketinden (`tamlik`/`kayit_kapsami`), Stüdyo için kanıt
 * görünümünden (`kismi`). İki taraf da aynı kümeyi üretir.
 */
export function reportPartialMeasureRefs(items) {
  return new Set((items ?? []).filter((item) => item?.tur === 'olcu'
    && (item.kismi === true || item.tamlik === 'partial' || item.kayit_kapsami === 'partial')).map((item) => item.id ?? item.kimlik));
}

/**
 * Veri bileşeninin kaynak notu (tablo, gösterge kartı, grafik). Stüdyo ve Word aynı metni gösterir. Ölçülerden biri
 * kısmi görünürlükteyse not, değerlerin yalnızca yetkili görünür görevleri yansıttığını açıkça söyler.
 */
export function reportComponentSourceNote(component, partialRefs = new Set()) {
  const base = componentUsesManagerSources(component)
    ? 'Kaynak: Rota kayıtları ve yöneticinin sağladığı ek kaynaklar. Sayısal değerler yalnızca yetkili Rota kayıtlarından sunucu tarafından hesaplanmıştır.'
    : 'Kaynak: Rota kayıtları. Sayısal değerler yetkili kayıtlardan sunucu tarafından hesaplanmıştır.';
  return componentMeasureRefs(component).some((ref) => partialRefs.has(ref))
    ? `${base} Değerler yalnızca yetkili görünür görevleri yansıtır; proje bütünü değildir.`
    : base;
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
  if (proposals === undefined) return { bilesenler: [], sorunlar: [] };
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
  const kept = [];
  for (const raw of proposals.slice(0, limit)) {
    const type = isPlainObject(raw) ? raw.tur : null;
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
    let data;
    try {
      data = structuredClone(raw.veri);
    } catch {
      issue('YAPI', identity);
      continue;
    }
    const dataComponent = REPORT_DATA_COMPONENTS.includes(type);
    let failure = null;
    if (dataComponent) {
      let measures = 0;
      let missing = 0;
      for (const [holder, key, cell] of measurePositions(type, data)) {
        if (!isPlainObject(cell) || cell.tur === 'metin') continue;
        const resolved = resolveReportMeasure(cell, index, evidencePackage);
        if (resolved.kod) { failure = resolved.kod; break; }
        holder[key] = resolved.olcu;
        measures += 1;
        if (resolved.olcu.tur === 'bos') missing += 1;
      }
      // Model satırı kendi kanıtını göstermelidir (sunucu sahipliğinde de satır kanıtı korunur).
      if (!failure && type === 'tablo' && Array.isArray(data.satirlar)
        && data.satirlar.some((row) => !isPlainObject(row) || !Array.isArray(row.kanitlar) || !row.kanitlar.length)) failure = 'GONDERGE';
      if (!failure && type !== 'tablo' && (!measures || missing === measures)) failure = 'VERI_YOK';
      if (!failure && type === 'tablo' && measures && missing === measures && !(data.sutunlar ?? []).some((column) => column?.tur === 'metin')) failure = 'VERI_YOK';
    }
    if (failure) {
      issue(failure, identity);
      continue;
    }
    try {
      const owner = dataComponent ? 'sunucu' : 'model';
      const candidate = { kimlik: identity.kimlik, tur: type, sira: 1, sahip: owner, icerik: REPORT_COMPONENT_FREE_CONTENT, kaynaklar: [], veri: data };
      // Zarf, yükteki göndergelerden kurulur; yük bozuksa doğrulayıcı aynı kapalı hatayı verir.
      try {
        candidate.kaynaklar = reportComponentPayloadRefs(type, data);
      } catch {
        candidate.kaynaklar = [];
      }
      const component = validateReportComponent(candidate, { bolum, koken: owner, knownRefs, chunkSources });
      kept.push(component);
      accepted.set(type, (accepted.get(type) ?? 0) + 1);
    } catch (error) {
      issue(issueCode(error), identity);
    }
  }
  // Alt başlık kendinden sonra gelen bir bileşeni tanıtır; sarkan alt başlık bileşenle birlikte düşer.
  const ordered = [];
  kept.forEach((component, position) => {
    if (component.tur === 'alt_baslik' && (!kept[position + 1] || kept[position + 1].tur === 'alt_baslik')) issue('YAPI', component);
    else ordered.push(component);
  });
  return { bilesenler: ordered, sorunlar: issues };
}

// ------------------------------------------------------------------ B1: kanonik v3 kompozisyon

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
 * @param {{ knownRefs?: Set<string>, sourcePackage?: object|null, style?: object, presentation?: ReadonlyArray<object>|null }} [options] - Bağlam.
 * @returns {object} Dondurulmuş kanonik kompozisyon.
 */
export function validateReportCompositionV3(composition, { knownRefs = null, sourcePackage = null, style, presentation = null } = {}) {
  exactKeys(composition, ['sema', 'rapor', 'bolumler', 'ek_kaynaklar'], '$');
  if (composition.sema !== REPORT_COMPOSITION_SCHEMA_V3) throw new ReportCompositionError('SEMA', '$.sema');
  if (!isPlainObject(composition.rapor) || !Object.hasOwn(composition.rapor, 'yapi')) throw new ReportCompositionError('ALAN', '$.rapor');
  if (!Array.isArray(composition.bolumler)) throw new ReportCompositionError('BOLUM', '$.bolumler');
  const structured = composition.rapor.yapi !== null;
  composition.bolumler.forEach((section, index) => {
    exactKeys(section, SECTION_KEYS, `$.bolumler[${index}]`);
    if (!structured && (section.amac !== null || section.kaynak_izni !== null)) throw new ReportCompositionError('ALAN', `$.bolumler[${index}]`);
    if (!Array.isArray(section.bloklar)) throw new ReportCompositionError('BLOK', `$.bolumler[${index}].bloklar`);
    section.bloklar.forEach((block, blockIndex) => exactKeys(block, BLOCK_KEYS, `$.bolumler[${index}].bloklar[${blockIndex}]`));
  });
  const core = validateReportComposition(coreProjection(composition), { knownRefs, sourcePackage, style });
  const chunkSources = sourcePackage ? new Map(sourcePackage.parcalar.map((chunk) => [chunk.kimlik, chunk.kaynak])) : null;
  const permissions = presentation ? new Map(presentation.map((entry) => [entry.bolum, entry])) : null;
  const sections = composition.bolumler.map((section, index) => {
    const path = `$.bolumler[${index}]`;
    let list;
    try {
      list = validateReportSectionComponents({ sema: REPORT_COMPONENT_SCHEMA, bolum: section.kimlik, bilesenler: section.bloklar }, {
        bolum: { kimlik: section.kimlik, rol: section.rol, kaynak_izni: section.kaynak_izni }, knownRefs, chunkSources
      });
    } catch (error) {
      if (error instanceof ReportComponentError) throw new ReportCompositionError('BLOK', `${path}.bloklar`);
      throw error;
    }
    const free = list.bilesenler.map((block) => block.icerik === REPORT_COMPONENT_FREE_CONTENT);
    const first = free.indexOf(true);
    if (first !== -1 && (list.bilesenler[0].icerik !== 'anlati' || free.lastIndexOf(true) - first + 1 !== free.filter(Boolean).length || first !== 1)) {
      throw new ReportCompositionError('SIRA', `${path}.bloklar`);
    }
    const refs = [...new Set(list.bilesenler.flatMap((block) => block.kaynaklar))];
    if (refs.length !== section.kaynaklar.length || refs.some((ref, refIndex) => section.kaynaklar[refIndex] !== ref)) throw new ReportCompositionError('GONDERGE', `${path}.kaynaklar`);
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
      sahip: coreSection.sahip, kaynaklar: Object.freeze(refs), bloklar: list.bilesenler,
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

/** Bileşenin göndergelerinden yönetici kaynağı (B…) kullanıp kullanmadığı; köken ayrımı için. */
export function componentUsesManagerSources(component) {
  return (component?.kaynaklar ?? []).some((ref) => REPORT_SOURCE_REF_PATTERN.test(ref));
}

/** Sorun kaydının Türkçe açıklaması; bileşen metnini, göndergeyi ya da ham yükü yansıtmaz. */
export function reportComponentIssueText(issue) {
  const label = issue?.bilesenTuru ? REPORT_COMPONENT_TYPE_LABELS[issue.bilesenTuru] : 'Önerilen bileşen';
  const text = REPORT_COMPONENT_ISSUE_TEXT[issue?.kod] ?? REPORT_COMPONENT_ISSUE_TEXT.YAPI;
  const alternative = REPORT_COMPONENT_ISSUE_ALTERNATIVE[issue?.kod];
  return `${label}: ${text}${alternative ? ` ${alternative}` : ''}`;
}
