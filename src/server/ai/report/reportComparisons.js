import 'server-only';
import { REPORT_COMPARISON_DIMENSIONS, REPORT_COMPARISON_MAX_ROWS } from '../../../domain/ai/report/reportRequest.js';

/**
 * Karşılaştırma tablosunun sayımları (`karsilastirmalar`): seçilen her boyutta açık ve geciken görevler, toplam gecikme
 * günü, dönemde tamamlananlar ve bunların terminine göre durumu. Yüzdeler ve ortalamalar gösterimde bu sayımlardan
 * hesaplanır. Toplam satırı grup satırlarının toplamı değil, kapsamın tekil görev sayımıdır.
 */

const PRIORITIES = Object.freeze([['critical', 'Kritik'], ['high', 'Yüksek'], ['medium', 'Orta'], ['low', 'Düşük']]);
const REST_LABELS = Object.freeze({ proje: 'proje', birim: 'birim' });
const UNKNOWN_UNIT = 'Birimi bilinmeyen';

const emptyRow = () => ({ acik: new Set(), tamamlanan: new Set(), onceki: new Set(), kayitDisi: 0, oncekiKayitDisi: 0 });

/** Görevler tek tek sayılır; birden çok satıra giren görev birleşen satırda bir kez kalır. */
function mergeRows(rows) {
  const merged = emptyRow();
  for (const row of rows) {
    for (const key of ['acik', 'tamamlanan', 'onceki']) for (const task of row[key]) merged[key].add(task);
    merged.kayitDisi += row.kayitDisi;
    merged.oncekiKayitDisi += row.oncekiKayitDisi;
  }
  return merged;
}

/**
 * Aynı adlı birimleri ayıran en kısa etiketler: önce ad, sonra bilinen en yakın üst birim, o da yetmezse bütün hiyerarşi.
 * Etiket yalnızca aynı adı taşıyan birimlerin hepsini ayırdığında kısaltılır.
 */
function unitLabels(units) {
  const labels = new Map();
  for (const [ad, same] of Map.groupBy(units.entries(), ([, unit]) => unit.ad)) {
    const stages = [
      () => ad,
      ({ ustler }) => { const nearest = ustler.find(Boolean); return nearest ? `${ad} (${nearest})` : ad; },
      ({ ustler }) => `${ad} (${ustler.map((name) => name ?? '—').join(' · ')})`
    ];
    const stage = stages.find((format) => new Set(same.map(([, unit]) => format(unit))).size === same.length) ?? stages.at(-1);
    for (const [key, unit] of same) labels.set(key, stage(unit));
  }
  return labels;
}

/**
 * @param {object} input
 * @param {string[]} input.boyutlar - Yöneticinin seçtiği boyutlar.
 * @param {object[]} input.acik - Veri anında açık görevler.
 * @param {object[]} input.tamamlanan - Dönemde tamamlanan, kaydı duran görevler.
 * @param {object[] | null} input.onceki - Karşılaştırma döneminde tamamlananlar; karşılaştırma yoksa `null`.
 * @param {(string | null)[]} input.kayitDisi - Silinen ya da taşınan görevlerin dönemdeki tamamlanmalarının projeleri.
 * @param {(string | null)[]} input.oncekiKayitDisi - Aynısı, karşılaştırma dönemi için.
 * @param {(task: object) => number} input.gecikmeGunu - Açık görevin gecikme günü; gecikmediyse 0.
 * @param {(task: object) => string | null} input.tamamlanmaGunu - İşin bittiği gün; hedefle bu gün karşılaştırılır.
 * @param {(task: object, donem: 'acik' | 'tamamlanan' | 'onceki') => string} input.projesi - Görevin o ölçüde yazıldığı proje.
 * @param {(task: object) => { anahtar: string, ad: string, ustler: (string | null)[] }[]} input.birimleri - Görevin sorumlularının bilinen birimleri; `ustler` yakından uzağa.
 * @param {(projectId: string) => string} input.projeAdi - Proje etiketi.
 * @param {string[]} input.seciliProjeler - Yöneticinin tek tek seçtiği projeler; işi olmasa da satırı yazılır.
 * @param {boolean} input.tam - Sayımların kapsamın tamamını gösterip göstermediği.
 * @returns {object | null} Karşılaştırılacak en az iki satır yoksa `null`.
 */
export function reportComparisons({
  boyutlar, acik, tamamlanan, onceki, kayitDisi = [], oncekiKayitDisi = [], gecikmeGunu, tamamlanmaGunu, projesi, birimleri, projeAdi, seciliProjeler = [], tam
}) {
  const counts = (row) => {
    const late = [...row.acik].map(gecikmeGunu).filter((days) => days > 0);
    const dated = [...row.tamamlanan].filter((task) => task.targetFinish && tamamlanmaGunu(task));
    return {
      acik: row.acik.size,
      geciken: late.length,
      gecikme_gunu: late.reduce((sum, days) => sum + days, 0),
      tamamlanan: row.tamamlanan.size + row.kayitDisi,
      terminli: dated.length,
      zamaninda: dated.filter((task) => tamamlanmaGunu(task) <= task.targetFinish).length,
      onceki: onceki ? row.onceki.size + row.oncekiKayitDisi : null
    };
  };
  const names = new Map();
  const unitKeys = (task) => {
    const units = birimleri(task);
    if (!units.length) return [null];
    return units.map(({ anahtar, ...unit }) => {
      names.set(anahtar, unit);
      return anahtar;
    });
  };
  const keysOf = {
    proje: (task, measure) => [projesi(task, measure)],
    birim: unitKeys,
    oncelik: (task) => [task.priority]
  };
  const group = (boyut) => {
    const rows = new Map();
    const rowOf = (key) => rows.get(key) ?? rows.set(key, emptyRow()).get(key);
    if (boyut === 'proje') seciliProjeler.forEach(rowOf);
    for (const [measure, tasks] of [['acik', acik], ['tamamlanan', tamamlanan], ['onceki', onceki ?? []]]) {
      for (const task of tasks) for (const key of keysOf[boyut](task, measure)) rowOf(key)[measure].add(task);
    }
    if (boyut === 'proje') {
      for (const projectId of kayitDisi) if (projectId) rowOf(projectId).kayitDisi += 1;
      for (const projectId of oncekiKayitDisi) if (projectId) rowOf(projectId).oncekiKayitDisi += 1;
    }
    // Silinen ya da taşınan tamamlanmalardan satırı bilinmeyen varsa iki dönem aynı kapsamda sayılamaz; satırlar farkı taşımaz.
    const unplaced = [...kayitDisi, ...oncekiKayitDisi].some((projectId) => boyut !== 'proje' || !projectId);
    const rowCounts = (row) => ({ ...counts(row), ...(unplaced ? { onceki: null } : {}) });
    if (boyut === 'oncelik') {
      return { boyut, satirlar: PRIORITIES.filter(([key]) => rows.has(key)).map(([key, ad]) => ({ ad, ...rowCounts(rows.get(key)) })) };
    }
    const labels = boyut === 'birim' ? unitLabels(names) : null;
    const label = (key) => (labels ? labels.get(key) : projeAdi(key));
    const unknown = rows.get(null);
    rows.delete(null);
    const volume = (row) => row.acik + row.tamamlanan;
    const listed = [...rows].map(([key, row]) => ({ row, ad: label(key), ...rowCounts(row) }))
      .sort((left, right) => volume(right) - volume(left) || left.ad.localeCompare(right.ad, 'tr'));
    const slots = REPORT_COMPARISON_MAX_ROWS - (unknown ? 1 : 0);
    const head = listed.length > slots ? listed.slice(0, slots - 1) : listed;
    const rest = listed.slice(head.length);
    // Kısmi görünürlükte pay hesaplanmaz; sıra da payı ima etmesin diye geciken sayısına göre kurulur.
    const share = (row) => (tam ? (row.acik ? row.geciken / row.acik : 0) : row.geciken);
    head.sort((left, right) => share(right) - share(left) || right.geciken - left.geciken || right.acik - left.acik || left.ad.localeCompare(right.ad, 'tr'));
    return {
      boyut,
      satirlar: [
        ...head.map(({ row, ...entry }) => entry),
        ...(rest.length ? [{ ad: `Diğer ${rest.length} ${REST_LABELS[boyut]}`, toplu: true, ...rowCounts(mergeRows(rest.map(({ row }) => row))) }] : []),
        ...(unknown ? [{ ad: UNKNOWN_UNIT, ...rowCounts(unknown) }] : [])
      ]
    };
  };
  const gruplar = REPORT_COMPARISON_DIMENSIONS.filter((boyut) => boyutlar.includes(boyut)).map(group).filter(({ satirlar }) => satirlar.length > 1);
  if (!gruplar.length) return null;
  const toplam = counts({
    acik: new Set(acik), tamamlanan: new Set(tamamlanan), onceki: new Set(onceki ?? []), kayitDisi: kayitDisi.length, oncekiKayitDisi: oncekiKayitDisi.length
  });
  return { tam, ...(kayitDisi.length ? { kayit_disi: kayitDisi.length } : {}), toplam, gruplar };
}
