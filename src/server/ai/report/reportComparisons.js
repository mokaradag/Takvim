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
 * @param {object} input
 * @param {string[]} input.boyutlar - Yöneticinin seçtiği boyutlar.
 * @param {object[]} input.acik - Veri anında açık görevler.
 * @param {object[]} input.tamamlanan - Dönemde tamamlanan, kaydı duran görevler.
 * @param {object[] | null} input.onceki - Karşılaştırma döneminde tamamlananlar; karşılaştırma yoksa `null`.
 * @param {(string | null)[]} input.kayitDisi - Silinen ya da taşınan görevlerin dönemdeki tamamlanmalarının projeleri.
 * @param {(string | null)[]} input.oncekiKayitDisi - Aynısı, karşılaştırma dönemi için.
 * @param {(task: object) => number} input.gecikmeGunu - Açık görevin gecikme günü; gecikmediyse 0.
 * @param {(task: object) => string | null} input.tamamlanmaGunu - Tamamlanan görevin günü.
 * @param {(task: object, donem: 'acik' | 'tamamlanan' | 'onceki') => string} input.projesi - Görevin o ölçüde yazıldığı proje.
 * @param {(task: object) => { anahtar: string, ad: string, ust: string | null }[]} input.birimleri - Görevin sorumlularının birimleri.
 * @param {(projectId: string) => string} input.projeAdi - Proje etiketi.
 * @param {boolean} input.tam - Sayımların kapsamın tamamını gösterip göstermediği.
 * @returns {object | null} Karşılaştırılacak en az iki satır yoksa `null`.
 */
export function reportComparisons({
  boyutlar, acik, tamamlanan, onceki, kayitDisi = [], oncekiKayitDisi = [], gecikmeGunu, tamamlanmaGunu, projesi, birimleri, projeAdi, tam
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
    return units.map(({ anahtar, ad, ust }) => {
      names.set(anahtar, { ad, ust });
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
    for (const [measure, tasks] of [['acik', acik], ['tamamlanan', tamamlanan], ['onceki', onceki ?? []]]) {
      for (const task of tasks) for (const key of keysOf[boyut](task, measure)) rowOf(key)[measure].add(task);
    }
    if (boyut === 'proje') {
      for (const projectId of kayitDisi) if (projectId) rowOf(projectId).kayitDisi += 1;
      for (const projectId of oncekiKayitDisi) if (projectId) rowOf(projectId).oncekiKayitDisi += 1;
    }
    if (boyut === 'oncelik') {
      return { boyut, satirlar: PRIORITIES.filter(([key]) => rows.has(key)).map(([key, ad]) => ({ ad, ...counts(rows.get(key)) })) };
    }
    const label = (key) => {
      if (boyut === 'proje') return projeAdi(key);
      const { ad, ust } = names.get(key);
      return ust && [...names.values()].filter((other) => other.ad === ad).length > 1 ? `${ad} (${ust})` : ad;
    };
    const unknown = rows.get(null);
    rows.delete(null);
    const volume = (row) => row.acik + row.tamamlanan;
    const listed = [...rows].map(([key, row]) => ({ row, ad: label(key), ...counts(row) }))
      .sort((left, right) => volume(right) - volume(left) || left.ad.localeCompare(right.ad, 'tr'));
    const head = listed.length > REPORT_COMPARISON_MAX_ROWS + (unknown ? -1 : 0) ? listed.slice(0, REPORT_COMPARISON_MAX_ROWS - 1) : listed;
    const rest = listed.slice(head.length);
    // Kısmi görünürlükte pay hesaplanmaz; sıra da payı ima etmesin diye geciken sayısına göre kurulur.
    const share = (row) => (tam ? (row.acik ? row.geciken / row.acik : 0) : row.geciken);
    head.sort((left, right) => share(right) - share(left) || right.geciken - left.geciken || right.acik - left.acik || left.ad.localeCompare(right.ad, 'tr'));
    return {
      boyut,
      satirlar: [
        ...head.map(({ row, ...entry }) => entry),
        ...(rest.length ? [{ ad: `Diğer ${rest.length} ${REST_LABELS[boyut]}`, ...counts(mergeRows(rest.map(({ row }) => row))) }] : []),
        ...(unknown ? [{ ad: UNKNOWN_UNIT, ...counts(unknown) }] : [])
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
