import {
  REPORT_BLOCK_CONTENT_RULES,
  REPORT_BLOCK_OWNERS,
  REPORT_BLOCK_TYPES,
  REPORT_COMPOSITION_SCHEMA,
  REPORT_COMPOSITION_SCHEMAS,
  REPORT_SECTION_ROLE_BY_ID,
  REPORT_SECTION_ROLES,
  REPORT_SERVER_BLOCKS_BY_ROLE
} from './reportComposition.js';
import { REPORT_NARRATIVE_LIMITS, REPORT_REQUEST_LIMITS } from './reportRequest.js';
import { validComponentText, RICH_TEXT_LIMITS } from './reportRichText.js';
import { REPORT_SOURCE_REF_PATTERN } from './reportSources.js';
import { REPORT_CUSTOM_SECTION_ID, REPORT_CUSTOM_SECTION_ROLES } from './reportStructure.js';

/**
 * Bilgin Aşama 4I-E3A — rapor bileşenleri sözleşmesi (`rapor-bileseni-1`; saf, istemci ve sunucuda ortak).
 *
 * Amaç: `4i-kompozisyon-1/2` bloklarının (`kimlik, tur, sira, sahip, icerik, kaynaklar`) üzerine, sekiz temel sunum
 * bileşeninin tür bazlı, kapalı ve sınırlı veri sözleşmesini kurmak. Bu sürümde sözleşme yalnızca saf doğrulama,
 * kanonik biçim ve v1/v2 izdüşümü olarak vardır: üretim yazım çağrısı, Stüdyo kaydı, kalıcı taslak ve Word üreticisi
 * bu bileşenleri ÜRETMEZ ve KABUL ETMEZ (bkz. `docs/BILGIN-4I-E-UYGULAMA-YOL-HARITASI.md` §13.1). v1/v2 kapalı şemaları,
 * `REPORT_BLOCK_CONTENT_RULES` ve kompozisyon özetleri değişmez; yeni içerik anahtarı yalnızca bu modülün kural
 * tablosundadır.
 *
 *   Liste   = { sema: 'rapor-bileseni-1', bolum, bilesenler: Bilesen[] }
 *   Bilesen = { kimlik, tur, sira, sahip, icerik, kaynaklar, veri }
 *
 * Kimlik: sabit içerikler bugünkü `<bolum>:<icerik>` kimliğini korur (ör. `faaliyetler:tablo_1`); serbest bileşenler
 * (`icerik: 'bilesen'`) `<bolum>:<tur>.<n>` kalıbındadır (ör. `faaliyetler:tablo.2`). Numara kimliktir, konum değildir:
 * konum `sira` alanındadır; yeni bileşen, bölümde bugüne kadar verilmiş (silinenler dâhil) en büyük numaranın bir
 * fazlasını alır ve bu verilme geçmişini çağıran tutar. Tür ya da bölüm kimliğin parçası olduğundan tür dönüştürme ve
 * bölümler arası taşıma kimliği koruyamaz (E4'e kalan açık kullanıcı eylemleridir).
 *
 * İzdüşüm: `izdusum` seçeneği listenin hangi kompozisyon sürümünden izdüşürüldüğünü bildirir. v2 kuralları yeni bileşen
 * kurallarıyla aynıdır; v1 izdüşümü v1 doğrulayıcısının kurallarıyla denetlenir (bölüm kurumsal kimliğe değil role
 * bağlıdır, öne çıkan tespitin bölümü sınırlanmaz) ve yalnızca bugünkü sabit içerikleri taşıyabilir.
 *
 * Sahiplik ve köken: model ve kullanıcı yalnızca kendi sahipliğinde bileşen gönderir. Açık sunucu kökeni serbest
 * bileşenlerde sunucu sahipliği gerektirir. Köken verilmezse derlenmiş liste farklı sahipleri içerebilir. Tipli sayısal değer (`{ tur: 'deger' }`) yalnızca sunucu
 * bileşeninde bulunur ve kaynak, birim, dönem ve kapsam taşır; model ve kullanıcı sayıyı yalnızca kanıt göndergesiyle
 * (`{ tur: 'gonderge' }`) anabilir, değeri sunucu çözer (E3B). Eksik değer `{ tur: 'bos' }`tur, sıfır sayılmaz.
 * Hesaplama motoru, birim dönüştürme ya da sayısal eşdeğerlik yoktur.
 *
 * Metin: her metin güvenilmez düz metindir; NFC ve baş/son boşluk kırpma dışında değiştirilmez, yorumlanmaz ve hiçbir
 * zaman biçim komutu sayılmaz. HTML, XML, CSS, betik ya da Word işaretlemesi için alan yoktur; bilinmeyen alan reddedilir.
 * Türkçe anlam çıkarımı (anahtar sözcük, düzenli ifade, sonek kuralı) yapılmaz.
 */

export const REPORT_COMPONENT_SCHEMA = 'rapor-bileseni-1';
/** Sekiz temel bileşen: E1'den beri kompozisyonun kapalı tür kümesidir; yeniden tanımlanmaz. */
export const REPORT_COMPONENT_TYPES = REPORT_BLOCK_TYPES;
export const REPORT_COMPONENT_OWNERS = REPORT_BLOCK_OWNERS;
/** Listeyi gönderen taraf; sahiplik kararını sunucu verir. */
export const REPORT_COMPONENT_ORIGINS = Object.freeze(['model', 'kullanici', 'sunucu']);
export const REPORT_COMPONENT_FREE_CONTENT = 'bilesen';
/** Bugünkü sabit içerikler (v1/v2 ile aynı) ve serbest bileşen içeriği. */
export const REPORT_COMPONENT_CONTENT_RULES = Object.freeze({
  ...REPORT_BLOCK_CONTENT_RULES,
  [REPORT_COMPONENT_FREE_CONTENT]: Object.freeze({ turler: REPORT_BLOCK_TYPES, sahipler: REPORT_BLOCK_OWNERS })
});
export const REPORT_COMPONENT_UNITS = Object.freeze(['adet', 'yuzde', 'gun', 'is_gunu', 'saat']);
export const REPORT_COMPONENT_VALUE_SOURCES = Object.freeze(['rota', 'ek_kaynak']);
export const REPORT_COMPONENT_CELL_KINDS = Object.freeze(['metin', 'deger', 'gonderge', 'bos']);
export const REPORT_HIGHLIGHT_KINDS = Object.freeze(['tespit', 'risk', 'karar_ihtiyaci', 'bilgi']);
export const REPORT_CHART_KINDS = Object.freeze([
  'cubuk', 'yatay_cubuk', 'cizgi', 'pasta', 'halka',
  'yigilmis_cubuk', 'yigilmis_yatay_cubuk', 'yuzde_yigilmis_cubuk', 'yuzde_yigilmis_yatay_cubuk', 'yigilmis_alan', 'zaman_cizelgesi'
]);
/** Yalnızca sunucunun kurduğu türler; modele önerilmez ve başka bir grafikten dönüştürülmez. */
export const REPORT_SERVER_CHART_KINDS = Object.freeze(['yigilmis_alan', 'zaman_cizelgesi']);
/**
 * Belgedeki bütün grafiklerin ölçüsü (`sunum.grafik_olcusu`): `normal` türün olağan boyutudur; `uyarlanir` az bilgi taşıyan
 * grafiği alçaltır ve uygun iki grafiği yan yana koyar; `kompakt` aynı kuralları daha dar ölçülerle uygular. Yöneticinin
 * tek grafik için seçtiği boyut hepsinden önce gelir.
 */
export const REPORT_CHART_SCALES = Object.freeze(['uyarlanir', 'normal', 'kompakt']);
/**
 * Son kabul kapısı: çizim türlerinin ortak biçim özellikleri. Bütün türler tek seri×nokta yükünü paylaşır; tür yalnızca
 * yönü (dikey/yatay), yığılmayı (toplam ya da yüzde) ve dilimli parça–bütün gösterimini belirler.
 *   - `dilim`: pasta ve halka; tek seri, 2–6 dilim, her dilim sunucunun ilan ettiği bir bölüntünün parçasıdır.
 *   - `zaman`: yatay eksen zamandır, değer ekseni çizilir.
 *   - `cizelge`: her satır bir görevdir; çubuk veri anından görevin hedef tarihine uzanır.
 *   - `yigin`: seriler aynı bütünün birbirini dışlayan parçalarıdır; `yuzde` yığında parçalar bütünü tamamlar.
 */
export const REPORT_CHART_SHAPES = Object.freeze({
  cubuk: Object.freeze({ yon: 'dikey', yigin: null, dilim: false }),
  yatay_cubuk: Object.freeze({ yon: 'yatay', yigin: null, dilim: false }),
  cizgi: Object.freeze({ yon: 'dikey', yigin: null, dilim: false, zaman: true }),
  pasta: Object.freeze({ yon: null, yigin: null, dilim: true }),
  halka: Object.freeze({ yon: null, yigin: null, dilim: true }),
  yigilmis_cubuk: Object.freeze({ yon: 'dikey', yigin: 'toplam', dilim: false }),
  yigilmis_yatay_cubuk: Object.freeze({ yon: 'yatay', yigin: 'toplam', dilim: false }),
  yuzde_yigilmis_cubuk: Object.freeze({ yon: 'dikey', yigin: 'yuzde', dilim: false }),
  yuzde_yigilmis_yatay_cubuk: Object.freeze({ yon: 'yatay', yigin: 'yuzde', dilim: false }),
  yigilmis_alan: Object.freeze({ yon: 'dikey', yigin: 'toplam', dilim: false, zaman: true }),
  zaman_cizelgesi: Object.freeze({ yon: 'yatay', yigin: null, dilim: false, cizelge: true })
});
/** Parça–bütün gösterimleri (dilimli ya da yığılmış): yalnızca toplanabilir sayım (`adet`) taşır. */
export function reportChartIsPartWhole(kind) {
  const shape = REPORT_CHART_SHAPES[kind];
  return Boolean(shape && (shape.dilim || shape.yigin));
}
/**
 * Yönetici sunum tercihi: grafik boyutu. Alan yoksa "Otomatik"tir; Stüdyo ve Word boyutu tür, kategori, seri ve etiket
 * uzunluğundan belirlenimci olarak seçer. Model bu alanı öneremez; yalnızca yönetici düzeni taşır.
 */
export const REPORT_CHART_SIZES = Object.freeze(['kompakt', 'standart', 'tam']);

export const REPORT_COMPONENT_LIMITS = Object.freeze({
  maxComponentsPerSection: 32,
  maxOrdinal: 99,
  maxRefsPerList: REPORT_NARRATIVE_LIMITS.maxRefsPerParagraph,
  maxRefsPerComponent: REPORT_NARRATIVE_LIMITS.maxRefsPerParagraph * (REPORT_NARRATIVE_LIMITS.maxParagraphsPerSection + 1),
  paragraphChars: RICH_TEXT_LIMITS.maxBlockChars,
  headingChars: RICH_TEXT_LIMITS.maxHeadingChars,
  highlightChars: RICH_TEXT_LIMITS.maxHighlightChars,
  listItems: 12,
  listItemChars: 400,
  captionChars: 160,
  tableColumns: 8,
  tableRows: 40,
  columnHeadingChars: 60,
  cellChars: 200,
  cards: 6,
  cardLabelChars: 60,
  chartSeries: 4,
  chartPoints: 12,
  chartSlices: 6,
  chartLabelChars: 40,
  scopeIdChars: 64
});

/** Bir bölümde aynı türden en çok kaç bileşen bulunabilir (tekrar edilebilir türler). */
export const REPORT_COMPONENT_MAX_PER_SECTION = Object.freeze({
  paragraf: REPORT_NARRATIVE_LIMITS.maxParagraphsPerSection,
  alt_baslik: 8,
  madde_listesi: 4,
  numarali_liste: 4,
  tablo: 3,
  gosterge_karti: 1,
  grafik: 2,
  vurgu_kutusu: 2
});

export const REPORT_COMPONENT_ERROR_MESSAGES = Object.freeze({
  ALAN: 'Bileşende bilinmeyen ya da eksik alan var.',
  SEMA: 'Bileşen sözleşmesinin sürümü desteklenmiyor.',
  BOLUM: 'Bileşen listesi geçerli bir rapor bölümüne bağlanamadı.',
  KIMLIK: 'Bileşen kimliği bölüm, tür ve numara kuralına uymuyor.',
  YINELENEN: 'Aynı bileşen kimliği, sütun ya da kaynak göndergesi birden çok kez kullanılamaz.',
  TUR: 'Bileşen türü kapalı listede değil.',
  SAHIP: 'Bileşenin sahibi bu içerik ya da gönderen için izinli değil.',
  ICERIK: 'Bileşenin içerik kaynağı bu tür ya da bölüm için izinli değil.',
  SIRA: 'Bileşen sırası 1’den başlayıp kesintisiz artmalıdır.',
  SINIR: 'Bileşen sayı, uzunluk ya da boyut sınırını aşıyor.',
  METIN: 'Metin boş, çok uzun ya da desteklenmeyen karakter içeriyor.',
  DEGER: 'Sayısal değer yalnızca sunucu bileşeninde, sınırlı, tipli ve kaynaklı olabilir.',
  BIRIM: 'Değerin birimi kapalı listede değil ya da sütun veya grafik birimiyle uyuşmuyor.',
  GONDERGE: 'Kaynak göndergesi geçersiz, izinsiz ya da bileşenle uyumsuz.',
  YAPI: 'Bileşenler bölümün yapı kurallarına uymuyor.'
});

export class ReportComponentError extends Error {
  /**
   * @param {keyof typeof REPORT_COMPONENT_ERROR_MESSAGES} code - Kararlı hata kodu.
   * @param {string|null} [path] - JSON alan yolu (ör. `$.bilesenler[2].veri.satirlar[0]`).
   */
  constructor(code, path = null) {
    super(REPORT_COMPONENT_ERROR_MESSAGES[code] ?? REPORT_COMPONENT_ERROR_MESSAGES.YAPI);
    this.name = 'ReportComponentError';
    this.code = code;
    this.path = path;
  }
}

const SECTION_ID = /^[a-z][a-z0-9_]{1,40}$/u;
const ROTA_REF = /^[EF][1-9]\d{0,14}$/u;
const SOURCE_ID = /^Y(?:0|[1-9]\d{0,2})$/u;
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/u;
export const COLUMN_ID = /^[a-z][a-z0-9_]{0,23}$/u;
const SCOPE_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]*$/u;
const SERVER_SECTION_ROLES = new Set(['kaynak_yontem', 'ekler']);
const NARRATIVE_CONTENT = new Set(['anlati', REPORT_COMPONENT_FREE_CONTENT]);
/** Birime göre yapısal değer sınırları; birimler arasında dönüştürme yapılmaz. */
const UNIT_RULES = Object.freeze({
  adet: { min: 0, max: 1e9, integer: true },
  yuzde: { min: 0, max: 100, decimals: 2 },
  gun: { min: -3660, max: 3660, integer: true },
  is_gunu: { min: -3660, max: 3660, integer: true },
  saat: { min: 0, max: 1e6, decimals: 2 }
});

const fail = (code, path) => { throw new ReportComponentError(code, path); };

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
}

function closed(value, keys, path, optional = []) {
  if (!isPlainObject(value)) fail('ALAN', path);
  const present = Object.keys(value);
  if (keys.some((key) => !Object.hasOwn(value, key)) || present.some((key) => !keys.includes(key) && !optional.includes(key))) fail('ALAN', path);
}

/** Yoğun dizi: boşluklu (seyrek) dizi, dizi olmayan değer ve sınır aşımı reddedilir. */
function dense(value, min, max, path) {
  if (!Array.isArray(value)) fail('ALAN', path);
  if (value.length < min || value.length > max) fail('SINIR', path);
  for (let index = 0; index < value.length; index += 1) if (!Object.hasOwn(value, index)) fail('ALAN', `${path}[${index}]`);
  return value;
}

/** Güvenilmez düz metin: NFC ve kırpma dışında değiştirilmez; görünmez, denetim ve yön karakterleri reddedilir. */
function text(value, limit, path) {
  if (!validComponentText(value)) fail('METIN', path);
  const normalized = value.normalize('NFC').trim();
  if (Array.from(normalized).length > limit) fail('SINIR', path);
  return normalized;
}

function isDay(value) {
  const match = typeof value === 'string' ? DAY.exec(value) : null;
  if (!match) return false;
  const date = new Date(0);
  date.setUTCFullYear(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return date.toISOString().slice(0, 10) === value;
}

function validateRefContext(ref, path, context, chunk) {
  if (context.knownRefs && !context.knownRefs.has(ref)) fail('GONDERGE', path);
  if (chunk && context.allowedSources) {
    const source = context.chunkSources?.get(ref);
    if (typeof source !== 'string' || !context.allowedSources.has(source)) fail('GONDERGE', path);
  }
}

/** Göndergeler: Rota (`E…`, sunucu türetimi `F…`) ve ek kaynak parçası (`B…`); yinelenen gönderge reddedilir. */
function refs(value, path, context, { min = 0, kind = null } = {}) {
  dense(value, 0, REPORT_COMPONENT_LIMITS.maxRefsPerList, path);
  if (value.length < min) fail('GONDERGE', path);
  const seen = new Set();
  value.forEach((ref, index) => {
    const at = `${path}[${index}]`;
    const rota = typeof ref === 'string' && ROTA_REF.test(ref);
    const chunk = typeof ref === 'string' && REPORT_SOURCE_REF_PATTERN.test(ref);
    if ((!rota && !chunk) || (kind === 'rota' && !rota) || (kind === 'ek_kaynak' && !chunk)) fail('GONDERGE', at);
    if (seen.has(ref)) fail('YINELENEN', at);
    validateRefContext(ref, at, context, chunk);
    seen.add(ref);
  });
  return Object.freeze([...value]);
}

function day(value, path) {
  if (!isDay(value)) fail('DEGER', path);
  return value;
}

export function isReportComponentScopeId(value) {
  return typeof value === 'string' && SCOPE_ID.test(value) && value.length <= REPORT_COMPONENT_LIMITS.scopeIdChars;
}

export function isReportProjectLabel(value) {
  // Proje kapsamı sunucunun ürettiği görünen etikettir. Kimliği kırpma ya da yeniden yazma.
  if (typeof value !== 'string' || value.length > REPORT_REQUEST_LIMITS.maxIdentifierLength) return false;
  try {
    return text(value, REPORT_REQUEST_LIMITS.maxIdentifierLength, '$.kapsam.kimlik') === value;
  } catch (error) {
    if (error instanceof ReportComponentError) return false;
    throw error;
  }
}

function scope(value, path, generated) {
  if (!isPlainObject(value)) fail('ALAN', path);
  if (value.tur === 'rapor') {
    closed(value, ['tur'], path);
    return Object.freeze({ tur: 'rapor' });
  }
  if (value.tur !== 'proje') fail('DEGER', `${path}.tur`);
  closed(value, ['tur', 'kimlik'], path);
  if (!(generated ? isReportProjectLabel : isReportComponentScopeId)(value.kimlik)) {
    if (typeof value.kimlik === 'string' && SCOPE_ID.test(value.kimlik)) fail('SINIR', `${path}.kimlik`);
    fail('DEGER', `${path}.kimlik`);
  }
  return Object.freeze({ tur: 'proje', kimlik: value.kimlik });
}

/** Tipli değer: yalnız sunucu bileşeninde; birim kapalı listeden, sayı birimin yapısal sınırında, kaynak türüyle uyumlu göndergeli. */
function typedValue(value, path, context, expectedUnit) {
  closed(value, ['tur', 'deger', 'birim', 'donem', 'kapsam', 'kaynak', 'kanitlar'], path);
  if (context.sahip !== 'sunucu') fail('DEGER', path);
  if (!REPORT_COMPONENT_UNITS.includes(value.birim)) fail('BIRIM', `${path}.birim`);
  if (expectedUnit && value.birim !== expectedUnit) fail('BIRIM', `${path}.birim`);
  const rule = UNIT_RULES[value.birim];
  const number = value.deger;
  if (typeof number !== 'number' || !Number.isFinite(number) || number < rule.min || number > rule.max
    || (rule.integer && !Number.isInteger(number)) || (rule.decimals !== undefined && Number(number.toFixed(rule.decimals)) !== number)) {
    fail('DEGER', `${path}.deger`);
  }
  closed(value.donem, ['baslangic', 'bitis'], `${path}.donem`);
  const start = day(value.donem.baslangic, `${path}.donem.baslangic`);
  const end = day(value.donem.bitis, `${path}.donem.bitis`);
  if (start > end) fail('DEGER', `${path}.donem`);
  if (!REPORT_COMPONENT_VALUE_SOURCES.includes(value.kaynak)) fail('DEGER', `${path}.kaynak`);
  return Object.freeze({
    tur: 'deger',
    deger: Object.is(number, -0) ? 0 : number,
    birim: value.birim,
    donem: Object.freeze({ baslangic: start, bitis: end }),
    kapsam: scope(value.kapsam, `${path}.kapsam`, context.generated),
    kaynak: value.kaynak,
    kanitlar: refs(value.kanitlar, `${path}.kanitlar`, context, { min: 1, kind: value.kaynak })
  });
}

/** Hücre/ölçü: metin, tipli değer, Rota ölçü göndergesi ya da açık eksik değer. */
function cell(value, path, context, { allowText, unit = null }) {
  if (!isPlainObject(value) || !REPORT_COMPONENT_CELL_KINDS.includes(value.tur)) fail('ALAN', path);
  if (value.tur === 'metin') {
    if (!allowText) fail('ALAN', path);
    closed(value, ['tur', 'metin'], path);
    return Object.freeze({ tur: 'metin', metin: text(value.metin, REPORT_COMPONENT_LIMITS.cellChars, `${path}.metin`) });
  }
  if (value.tur === 'bos') {
    closed(value, ['tur'], path);
    return Object.freeze({ tur: 'bos' });
  }
  if (allowText === 'only') fail('ALAN', path);
  if (value.tur === 'gonderge') {
    closed(value, ['tur', 'gonderge'], path);
    const [ref] = refs([value.gonderge], `${path}.gonderge`, context, { min: 1, kind: 'rota' });
    return Object.freeze({ tur: 'gonderge', gonderge: ref });
  }
  return typedValue(value, path, context, unit);
}

function listPayload(value, path, context) {
  closed(value, ['ogeler'], path);
  const items = dense(value.ogeler, 1, REPORT_COMPONENT_LIMITS.listItems, `${path}.ogeler`).map((item, index) => {
    const at = `${path}.ogeler[${index}]`;
    closed(item, ['metin', 'kanitlar'], at);
    return Object.freeze({
      metin: text(item.metin, REPORT_COMPONENT_LIMITS.listItemChars, `${at}.metin`),
      kanitlar: refs(item.kanitlar, `${at}.kanitlar`, context, { min: context.sahip === 'model' ? 1 : 0 })
    });
  });
  return Object.freeze({ ogeler: Object.freeze(items) });
}

function tablePayload(value, path, context) {
  closed(value, ['baslik', 'sutunlar', 'satirlar'], path);
  const ids = new Set();
  const columns = dense(value.sutunlar, 1, REPORT_COMPONENT_LIMITS.tableColumns, `${path}.sutunlar`).map((column, index) => {
    const at = `${path}.sutunlar[${index}]`;
    const measure = isPlainObject(column) && column.tur === 'olcu';
    closed(column, measure ? ['kimlik', 'baslik', 'tur', 'birim'] : ['kimlik', 'baslik', 'tur'], at);
    if (typeof column.kimlik !== 'string' || !COLUMN_ID.test(column.kimlik)) fail('KIMLIK', `${at}.kimlik`);
    if (ids.has(column.kimlik)) fail('YINELENEN', `${at}.kimlik`);
    ids.add(column.kimlik);
    if (!measure && column.tur !== 'metin') fail('ALAN', `${at}.tur`);
    if (measure && !REPORT_COMPONENT_UNITS.includes(column.birim)) fail('BIRIM', `${at}.birim`);
    return Object.freeze({
      kimlik: column.kimlik,
      baslik: text(column.baslik, REPORT_COMPONENT_LIMITS.columnHeadingChars, `${at}.baslik`),
      tur: column.tur,
      ...(measure ? { birim: column.birim } : {})
    });
  });
  const rows = dense(value.satirlar, 1, REPORT_COMPONENT_LIMITS.tableRows, `${path}.satirlar`).map((row, rowIndex) => {
    const at = `${path}.satirlar[${rowIndex}]`;
    closed(row, ['hucreler', 'kanitlar'], at);
    if (!Array.isArray(row.hucreler) || row.hucreler.length !== columns.length) fail('YAPI', `${at}.hucreler`);
    const cells = dense(row.hucreler, columns.length, columns.length, `${at}.hucreler`).map((entry, cellIndex) => {
      const column = columns[cellIndex];
      return cell(entry, `${at}.hucreler[${cellIndex}]`, context, column.tur === 'metin' ? { allowText: 'only' } : { allowText: false, unit: column.birim });
    });
    return Object.freeze({
      hucreler: Object.freeze(cells),
      kanitlar: refs(row.kanitlar, `${at}.kanitlar`, context, { min: context.sahip === 'model' || context.deriveRefs ? 1 : 0 })
    });
  });
  return Object.freeze({ baslik: text(value.baslik, REPORT_COMPONENT_LIMITS.captionChars, `${path}.baslik`), sutunlar: Object.freeze(columns), satirlar: Object.freeze(rows) });
}

function cardsPayload(value, path, context) {
  closed(value, ['kartlar'], path);
  const cards = dense(value.kartlar, 1, REPORT_COMPONENT_LIMITS.cards, `${path}.kartlar`).map((card, index) => {
    const at = `${path}.kartlar[${index}]`;
    // Son kabul kapısı: isteğe bağlı `onceki`, aynı ölçünün karşılaştırma dönemindeki değeridir (dönem karşılaştırma
    // kartı). Birim ve karşılaştırılabilirlik sunucuda denetlenir; değişim sunucuda hesaplanır, saklanmaz.
    closed(card, ['etiket', 'olcu'], at, ['onceki']);
    const olcu = cell(card.olcu, `${at}.olcu`, context, { allowText: false });
    const previous = Object.hasOwn(card, 'onceki')
      ? cell(card.onceki, `${at}.onceki`, context, { allowText: false, unit: olcu.tur === 'deger' ? olcu.birim : null })
      : undefined;
    if (previous?.tur === 'deger' && olcu.tur !== 'deger') fail('YAPI', `${at}.onceki`);
    return Object.freeze({
      etiket: text(card.etiket, REPORT_COMPONENT_LIMITS.cardLabelChars, `${at}.etiket`),
      olcu,
      ...(previous ? { onceki: previous } : {})
    });
  });
  return Object.freeze({ kartlar: Object.freeze(cards) });
}

function chartPayload(value, path, context) {
  closed(value, ['baslik', 'cizim', 'birim', 'seriler'], path, ['boyut']);
  if (!REPORT_CHART_KINDS.includes(value.cizim)) fail('ALAN', `${path}.cizim`);
  if (!REPORT_COMPONENT_UNITS.includes(value.birim)) fail('BIRIM', `${path}.birim`);
  if (Object.hasOwn(value, 'boyut') && !REPORT_CHART_SIZES.includes(value.boyut)) fail('ALAN', `${path}.boyut`);
  const shape = REPORT_CHART_SHAPES[value.cizim];
  // Parça–bütün gösterimi yalnızca toplanabilir sayım taşır; yüzde, gün ya da saat dilimlenmez ve yığılmaz.
  if ((shape.dilim || shape.yigin) && value.birim !== 'adet') fail('BIRIM', `${path}.birim`);
  const names = new Set();
  let labels = null;
  const series = dense(value.seriler, 1, REPORT_COMPONENT_LIMITS.chartSeries, `${path}.seriler`).map((entry, index) => {
    const at = `${path}.seriler[${index}]`;
    closed(entry, ['ad', 'noktalar'], at);
    const name = text(entry.ad, REPORT_COMPONENT_LIMITS.chartLabelChars, `${at}.ad`);
    if (names.has(name)) fail('YINELENEN', `${at}.ad`);
    names.add(name);
    const points = dense(entry.noktalar, 1, REPORT_COMPONENT_LIMITS.chartPoints, `${at}.noktalar`).map((point, pointIndex) => {
      const pointPath = `${at}.noktalar[${pointIndex}]`;
      closed(point, ['etiket', 'olcu'], pointPath);
      return Object.freeze({
        etiket: text(point.etiket, REPORT_COMPONENT_LIMITS.chartLabelChars, `${pointPath}.etiket`),
        olcu: cell(point.olcu, `${pointPath}.olcu`, context, { allowText: false, unit: value.birim })
      });
    });
    // Tek eksenli grafikte bütün seriler aynı kategori dizisini taşır; eksik nokta `bos` ile açıkça belirtilir.
    const sequence = points.map((point) => point.etiket);
    if (new Set(sequence).size !== sequence.length) fail('YINELENEN', `${at}.noktalar`);
    if (labels && (labels.length !== sequence.length || labels.some((label, labelIndex) => label !== sequence[labelIndex]))) fail('YAPI', `${at}.noktalar`);
    labels ??= sequence;
    return Object.freeze({ ad: name, noktalar: Object.freeze(points) });
  });
  // Dilimli grafik tek seridir ve 2–6 dilim taşır; yığılmış grafik en az iki parça (seri) ister.
  if (shape.dilim && (series.length !== 1 || labels.length < 2 || labels.length > REPORT_COMPONENT_LIMITS.chartSlices)) fail('YAPI', `${path}.seriler`);
  if (shape.yigin && series.length < 2) fail('YAPI', `${path}.seriler`);
  if (shape.cizelge && (series.length !== 1 || value.birim !== 'gun')) fail('YAPI', `${path}.seriler`);
  return Object.freeze({
    baslik: text(value.baslik, REPORT_COMPONENT_LIMITS.captionChars, `${path}.baslik`), cizim: value.cizim, birim: value.birim, seriler: Object.freeze(series),
    ...(Object.hasOwn(value, 'boyut') ? { boyut: value.boyut } : {})
  });
}

const PAYLOADS = Object.freeze({
  paragraf(value, path, context) {
    closed(value, ['metin', 'kanitlar'], path);
    return Object.freeze({
      metin: text(value.metin, REPORT_COMPONENT_LIMITS.paragraphChars, `${path}.metin`),
      kanitlar: refs(value.kanitlar, `${path}.kanitlar`, context, { min: context.sahip === 'model' ? 1 : 0 })
    });
  },
  alt_baslik(value, path) {
    closed(value, ['metin'], path);
    return Object.freeze({ metin: text(value.metin, REPORT_COMPONENT_LIMITS.headingChars, `${path}.metin`) });
  },
  madde_listesi: listPayload,
  numarali_liste: listPayload,
  tablo: tablePayload,
  gosterge_karti: cardsPayload,
  grafik: chartPayload,
  vurgu_kutusu(value, path, context) {
    closed(value, ['nitelik', 'metin', 'kanitlar'], path);
    if (!REPORT_HIGHLIGHT_KINDS.includes(value.nitelik)) fail('ALAN', `${path}.nitelik`);
    return Object.freeze({
      nitelik: value.nitelik,
      metin: text(value.metin, REPORT_COMPONENT_LIMITS.highlightChars, `${path}.metin`),
      kanitlar: refs(value.kanitlar, `${path}.kanitlar`, context, { min: context.sahip === 'model' ? 1 : 0 })
    });
  }
});

/**
 * Yükteki göndergeler belge sırasıyla; zarftaki `kaynaklar` bunların sıralı ve tekil birleşimidir. Bileşeni kuran
 * taraf (E3B'de sunucu) zarfı bu işlevle hesaplar; doğrulayıcı aynı işlevle karşılaştırır.
 *
 * @param {string} type - Bileşen türü.
 * @param {object|null} data - Tür yükü.
 * @returns {string[]} Sıralı ve tekil göndergeler.
 */
export function reportComponentPayloadRefs(type, data) {
  return [...new Set(payloadRefs(type, data))];
}

function payloadRefs(type, data) {
  if (!data) return [];
  if (type === 'paragraf' || type === 'vurgu_kutusu') return data.kanitlar;
  if (type === 'madde_listesi' || type === 'numarali_liste') return data.ogeler.flatMap((item) => item.kanitlar);
  const measureRefs = (measure) => (measure.tur === 'gonderge' ? [measure.gonderge] : measure.tur === 'deger' ? measure.kanitlar : []);
  if (type === 'tablo') return data.satirlar.flatMap((row) => [...row.hucreler.flatMap(measureRefs), ...row.kanitlar]);
  if (type === 'gosterge_karti') return data.kartlar.flatMap((card) => [...measureRefs(card.olcu), ...(card.onceki ? measureRefs(card.onceki) : [])]);
  if (type === 'grafik') return data.seriler.flatMap((entry) => entry.noktalar.flatMap((point) => measureRefs(point.olcu)));
  return [];
}

/** İzdüşüm kaynağı: yok (yeni bileşen) ya da kompozisyon sürümü; yalnızca v1 ayrı kuralla denetlenir. */
function isV1Projection(options) {
  const source = options?.izdusum;
  if (source === undefined || source === null) return false;
  if (!REPORT_COMPOSITION_SCHEMAS.includes(source)) fail('SEMA', '$');
  return source === REPORT_COMPOSITION_SCHEMA;
}

function sectionRole(section, v1 = false) {
  if (!isPlainObject(section) || typeof section.kimlik !== 'string' || !SECTION_ID.test(section.kimlik)) fail('BOLUM', '$.bolum');
  // v1 bölümü kurumsal kimliğe değil rolüne bağlıdır; v1 doğrulayıcısı gibi rol v1 rol kümesinden olmalıdır.
  if (v1) {
    if (!REPORT_SECTION_ROLES.includes(section.rol)) fail('BOLUM', '$.bolum');
    return section.rol;
  }
  const custom = REPORT_CUSTOM_SECTION_ID.test(section.kimlik);
  const role = custom ? section.rol : (Object.hasOwn(REPORT_SECTION_ROLE_BY_ID, section.kimlik) ? REPORT_SECTION_ROLE_BY_ID[section.kimlik] : null);
  if (!role || !(custom ? REPORT_CUSTOM_SECTION_ROLES.includes(role) : REPORT_SECTION_ROLES.includes(role)) || (section.rol !== undefined && section.rol !== role)) {
    fail('BOLUM', '$.bolum');
  }
  return role;
}

function contextOf(options, section) {
  const koken = options.koken ?? null;
  if (koken !== null && !REPORT_COMPONENT_ORIGINS.includes(koken)) fail('SAHIP', '$');
  const { knownRefs = null, chunkSources = null } = options;
  if (knownRefs !== null && !(knownRefs instanceof Set)) fail('GONDERGE', '$.knownRefs');
  if (chunkSources !== null && !(chunkSources instanceof Map)) fail('GONDERGE', '$.chunkSources');
  let allowedSources = null;
  if (section?.kaynak_izni !== undefined && section.kaynak_izni !== null) {
    const ids = Array.isArray(section.kaynak_izni) ? Array.from(section.kaynak_izni) : null;
    if (!ids || ids.some((id) => typeof id !== 'string' || !SOURCE_ID.test(id))) fail('BOLUM', '$.bolum');
    allowedSources = new Set(ids);
  }
  return { koken, knownRefs, chunkSources, allowedSources, generated: options.generated === true };
}

/**
 * Tek bileşeni kapalı sözleşmeyle doğrular ve kanonik, dondurulmuş biçimini döndürür.
 * Kanıt paketine üyelik `knownRefs` ile denetlenir. Bölüm izin listesi varsa her B göndergesi `chunkSources`
 * eşlemesinde izinli bir belgeye bağlanmalıdır. Bu bağlamlar olmadan doğrulama yalnızca yapısaldır.
 *
 * @param {object} raw - Aday bileşen.
 * @param {{ bolum: { kimlik: string, rol?: string, kaynak_izni?: string[]|null }, koken?: 'model'|'kullanici'|'sunucu',
 *           knownRefs?: Set<string>, chunkSources?: Map<string, string>, path?: string, deriveRefs?: boolean,
 *           izdusum?: '4i-kompozisyon-1'|'4i-kompozisyon-2' }} options - Bölüm ve köken bağlamı; izdüşümde kaynak sürüm.
 * @returns {object} Kanonik bileşen.
 */
export function validateReportComponent(raw, options) {
  const section = options?.bolum;
  const v1 = isV1Projection(options);
  const role = sectionRole(section, v1);
  return componentIn(raw, options?.path ?? '$', { ...contextOf(options ?? {}, section), bolum: section.kimlik, rol: role, v1, deriveRefs: options?.deriveRefs === true });
}

function componentIn(raw, path, context) {
  closed(raw, ['kimlik', 'tur', 'sira', 'sahip', 'icerik', 'kaynaklar', 'veri'], path);
  if (!REPORT_COMPONENT_TYPES.includes(raw.tur)) fail('TUR', `${path}.tur`);
  if (!REPORT_COMPONENT_OWNERS.includes(raw.sahip)) fail('SAHIP', `${path}.sahip`);
  // Açık köken, serbest bileşenin ve model ya da kullanıcı gönderiminin sahibini belirler.
  const free = raw.icerik === REPORT_COMPONENT_FREE_CONTENT;
  if (context.koken && (context.koken !== 'sunucu' || free) && raw.sahip !== context.koken) fail('SAHIP', `${path}.sahip`);
  const rule = typeof raw.icerik === 'string'
    ? Object.getOwnPropertyDescriptor(REPORT_COMPONENT_CONTENT_RULES, raw.icerik)?.value : null;
  if (!rule || !rule.turler.includes(raw.tur)) fail('ICERIK', `${path}.icerik`);
  if (!rule.sahipler.includes(raw.sahip)) fail('SAHIP', `${path}.sahip`);
  const serverSection = SERVER_SECTION_ROLES.has(context.rol);
  if (free) {
    // v1 kompozisyonunda serbest bileşen yoktur: v1 izdüşümü yalnızca bugünkü sabit içerikleri taşır.
    if (context.v1) fail('ICERIK', `${path}.icerik`);
    const match = typeof raw.kimlik === 'string' ? /^([a-z][a-z0-9_]{1,40}):([a-z_]+)\.([1-9]\d?)$/u.exec(raw.kimlik) : null;
    if (!match || match[1] !== context.bolum || match[2] !== raw.tur) fail('KIMLIK', `${path}.kimlik`);
    // Kaynak notu ve ekler bölümleri yalnızca bugünkü sunucu içeriğini taşır.
    if (serverSection) fail('YAPI', `${path}.icerik`);
  } else {
    if (raw.kimlik !== `${context.bolum}:${raw.icerik}`) fail('KIMLIK', `${path}.kimlik`);
    // Sabit sunucu içerikleri kurumsal bölüm kimliğine, öne çıkan tespit yalnızca açılış bölümüne bağlıdır. v1
    // izdüşümünde v1 kuralı geçerlidir: sunucu içeriği bölüm rolüne bağlıdır ve öne çıkan tespitin bölümü sınırlanmaz.
    const serverRole = context.v1 ? context.rol
      : (Object.hasOwn(REPORT_SECTION_ROLE_BY_ID, context.bolum) ? REPORT_SECTION_ROLE_BY_ID[context.bolum] : null);
    if (raw.sahip === 'sunucu' ? !REPORT_SERVER_BLOCKS_BY_ROLE[serverRole]?.includes(raw.icerik) : serverSection) fail('ICERIK', `${path}.icerik`);
    if (!context.v1 && raw.icerik === 'one_cikan_tespit' && context.bolum !== 'yonetici_degerlendirmesi') fail('ICERIK', `${path}.icerik`);
  }
  if (!Number.isSafeInteger(raw.sira) || raw.sira < 1 || raw.sira > REPORT_COMPONENT_LIMITS.maxComponentsPerSection) fail('SIRA', `${path}.sira`);
  const componentContext = { ...context, sahip: raw.sahip };
  let data = null;
  if (free) data = PAYLOADS[raw.tur](raw.veri, `${path}.veri`, componentContext);
  else if (raw.veri !== null) fail('ALAN', `${path}.veri`);
  dense(raw.kaynaklar, 0, REPORT_COMPONENT_LIMITS.maxRefsPerComponent, `${path}.kaynaklar`);
  let envelopeRefs;
  if (free) {
    const expected = reportComponentPayloadRefs(raw.tur, data);
    if (expected.length > REPORT_COMPONENT_LIMITS.maxRefsPerComponent) fail('SINIR', `${path}.kaynaklar`);
    if (!context.deriveRefs && (raw.kaynaklar.length !== expected.length || raw.kaynaklar.some((ref, index) => ref !== expected[index]))) fail('GONDERGE', `${path}.kaynaklar`);
    envelopeRefs = Object.freeze(expected);
  } else {
    // Bugünkü sabit içerikte: sunucu bloğu değerini kanıt paketinden kendisi hesaplar, gönderge taşımaz (v1/v2 kuralı).
    if (raw.sahip === 'sunucu' && raw.kaynaklar.length) fail('GONDERGE', `${path}.kaynaklar`);
    const seen = new Set();
    raw.kaynaklar.forEach((ref, index) => {
      const at = `${path}.kaynaklar[${index}]`;
      if (typeof ref !== 'string' || (!ROTA_REF.test(ref) && !REPORT_SOURCE_REF_PATTERN.test(ref))) fail('GONDERGE', at);
      if (seen.has(ref)) fail('YINELENEN', at);
      validateRefContext(ref, at, context, REPORT_SOURCE_REF_PATTERN.test(ref));
      seen.add(ref);
    });
    envelopeRefs = Object.freeze([...raw.kaynaklar]);
  }
  return Object.freeze({ kimlik: raw.kimlik, tur: raw.tur, sira: raw.sira, sahip: raw.sahip, icerik: raw.icerik, kaynaklar: envelopeRefs, veri: data });
}

/**
 * Bir bölümün bileşen listesini doğrular: sürüm, bölüm bağı, kesintisiz sıra, tekil kimlik, tür başına tekrar sınırı,
 * anlatı rolünün korunması (anlatı bölümünde en az bir model ya da kullanıcı paragrafı) ve alt başlık hiyerarşisi.
 * Gönderge bağlamı `validateReportComponent` ile aynı kuralları izler.
 *
 * @param {object} raw - `{ sema, bolum, bilesenler }`.
 * @param {{ bolum: { kimlik: string, rol?: string, kaynak_izni?: string[]|null }, koken?: string, knownRefs?: Set<string>,
 *           chunkSources?: Map<string, string>, izdusum?: '4i-kompozisyon-1'|'4i-kompozisyon-2' }} options - Bölüm
 *           bağlamı (çözümlenmiş yapıdan ya da izdüşürülen kompozisyondan) ve gönderen.
 * @returns {object} Kanonik ve dondurulmuş liste.
 */
export function validateReportSectionComponents(raw, options) {
  closed(raw, ['sema', 'bolum', 'bilesenler'], '$');
  if (raw.sema !== REPORT_COMPONENT_SCHEMA) fail('SEMA', '$.sema');
  const section = options?.bolum;
  const v1 = isV1Projection(options);
  const role = sectionRole(section, v1);
  if (raw.bolum !== section.kimlik) fail('BOLUM', '$.bolum');
  const context = { ...contextOf(options ?? {}, section), bolum: section.kimlik, rol: role, v1 };
  const list = dense(raw.bilesenler, 1, REPORT_COMPONENT_LIMITS.maxComponentsPerSection, '$.bilesenler');
  const ids = new Set();
  const counts = new Map();
  const components = list.map((entry, index) => {
    const path = `$.bilesenler[${index}]`;
    const component = componentIn(entry, path, context);
    if (component.sira !== index + 1) fail('SIRA', `${path}.sira`);
    if (ids.has(component.kimlik)) fail('YINELENEN', `${path}.kimlik`);
    ids.add(component.kimlik);
    counts.set(component.tur, (counts.get(component.tur) ?? 0) + 1);
    if (counts.get(component.tur) > REPORT_COMPONENT_MAX_PER_SECTION[component.tur]) fail('SINIR', `${path}.tur`);
    return component;
  });
  const serverSection = SERVER_SECTION_ROLES.has(role);
  const narrative = components.some((component) => component.tur === 'paragraf' && component.sahip !== 'sunucu' && NARRATIVE_CONTENT.has(component.icerik));
  // Kullanıcı tercihi anlatı rolünü kaldıramaz: anlatı bölümü yalnızca tablo, kart ya da grafikten oluşamaz.
  if (serverSection ? components.some((component) => component.sahip !== 'sunucu') : !narrative) fail('YAPI', '$.bilesenler');
  components.forEach((component, index) => {
    if (component.tur !== 'alt_baslik') return;
    const next = components[index + 1];
    if (options.placement && options.placement[index] !== null && (options.placement[index + 1] ?? options.blockCount) > options.placement[index]) return;
    if (!next || next.tur === 'alt_baslik') fail('YAPI', `$.bilesenler[${index}]`);
  });
  return Object.freeze({ sema: REPORT_COMPONENT_SCHEMA, bolum: section.kimlik, bilesenler: Object.freeze(components) });
}

/** Serbest bileşen kimliği: `<bolum>:<tur>.<n>`. */
export function reportComponentId(sectionId, type, ordinal) {
  if (typeof sectionId !== 'string' || !SECTION_ID.test(sectionId) || !REPORT_COMPONENT_TYPES.includes(type)
    || !Number.isSafeInteger(ordinal) || ordinal < 1 || ordinal > REPORT_COMPONENT_LIMITS.maxOrdinal) {
    throw new ReportComponentError('KIMLIK', '$.kimlik');
  }
  return `${sectionId}:${type}.${ordinal}`;
}

/**
 * Yeni serbest bileşenin kimliği: aynı bölüm ve türde bugüne kadar verilmiş en büyük numaranın bir fazlası; sınır
 * doluysa `null`. Kimlik kararlıdır ve silinen bileşenin numarası yeniden verilmez. Güncel liste bunu tek başına
 * sağlayamaz (en büyük numaralı bileşen silinince numara boşa çıkar); bu yüzden çağıran, bölümde verilmiş bütün
 * kimliklerin geçmişini (`verilenler`, silinenler dâhil) zorunlu olarak verir.
 *
 * @param {string} sectionId - Bölüm kimliği.
 * @param {string} type - Bileşen türü.
 * @param {object[]} components - Bölümün güncel bileşenleri.
 * @param {string[]} verilenler - Bu bölümde bugüne kadar verilmiş kimlikler (silinenler dâhil).
 * @returns {string|null} Yeni kimlik ya da `null`.
 */
export function nextReportComponentId(sectionId, type, components, verilenler) {
  if (!Array.isArray(components) || !Array.isArray(verilenler)) fail('KIMLIK', '$.kimlik');
  const prefix = reportComponentId(sectionId, type, 1).slice(0, -1);
  const used = [...components.map((component) => component?.kimlik), ...verilenler]
    .filter((id) => typeof id === 'string' && id.startsWith(prefix) && /^[1-9]\d?$/u.test(id.slice(prefix.length)))
    .map((id) => Number(id.slice(prefix.length)));
  const next = (used.length ? Math.max(...used) : 0) + 1;
  return next > REPORT_COMPONENT_LIMITS.maxOrdinal ? null : reportComponentId(sectionId, type, next);
}

/**
 * Doğrulanmış `4i-kompozisyon-1/2` kompozisyonunu bileşen listelerine izdüşürür. Bugünkü her blok değişmeden
 * sabit içerikli bileşen olur (`veri: null`: içerik bugünkü üreticilerdedir — anlatı zengin metin belgesinde, sunucu
 * blokları kanıt paketinden belge üreticisinde). İzdüşüm kompozisyonu değiştirmez ve onay özetine girmez.
 *
 * @param {object} composition - `validateReportComposition` çıktısı.
 * @returns {object[]} Bölüm sırasıyla `{ sema, bolum, bilesenler }` listeleri.
 */
export function projectReportCompositionComponents(composition) {
  return Object.freeze(composition.bolumler.map((section) => Object.freeze({
    sema: REPORT_COMPONENT_SCHEMA,
    bolum: section.kimlik,
    bilesenler: Object.freeze(section.bloklar.map((block) => Object.freeze({ ...block, kaynaklar: Object.freeze([...block.kaynaklar]), veri: null })))
  })));
}

/**
 * Kanonik JSON: liste önce doğrulanır; alan sırası sözleşmeyle sabittir, metin NFC'dir. Kanonik çıktının yeniden
 * doğrulanması aynı metni verir (gidiş-dönüş). Özet (ör. SHA-256) çağıranın sorumluluğundadır.
 */
export function canonicalReportComponentsJson(raw, options) {
  return JSON.stringify(validateReportSectionComponents(raw, options));
}
